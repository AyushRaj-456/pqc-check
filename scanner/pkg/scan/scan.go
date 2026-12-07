// Package scan performs two-probe TLS handshakes (X25519MLKEM768 then classical
// baseline) over a guard-validated, IP-pinned port 443 TCP connection.
package scan

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"errors"
	"io"
	"net"
	"os"
	"strings"
	"syscall"
	"time"

	"github.com/check-pqc/check-pqc/scanner/pkg/guard"
)

// Status values returned by the scanner per docs/04-SCANNER-SPEC.md §2.
type Status string

const (
	StatusPQHybrid    Status = "pq_hybrid"
	StatusClassical   Status = "classical"
	StatusNoTLS       Status = "no_tls"
	StatusUnreachable Status = "unreachable"
	StatusBlocked     Status = "blocked"
	StatusError       Status = "error"
)

// Machine-readable detail codes (never raw network error strings).
const (
	DetailGuardRejected = "guard_rejected"
	DetailDNSFailed     = "dns_failed"
	DetailConnectTimeout = "connect_timeout"
	DetailConnectRefused = "connect_refused"
	DetailConnectFailed  = "connect_failed"
	DetailNotTLS        = "not_tls"
	DetailTLSAlert      = "tls_alert"
	DetailScanError     = "scan_error"
)

// Default timeouts per docs/04-SCANNER-SPEC.md §3.
const (
	DefaultDialTimeout      = 4 * time.Second
	DefaultHandshakeTimeout = 4 * time.Second
	DefaultScanTimeout      = 10 * time.Second
)

// Dialer abstracts TCP dialing for dependency injection in tests.
type Dialer interface {
	DialContext(ctx context.Context, network, address string) (net.Conn, error)
}

// CertificateInfo holds informational fields from the peer leaf certificate.
// Certificates are classical today; this is informational only.
type CertificateInfo struct {
	KeyType  string `json:"keyType"`
	SigAlg   string `json:"sigAlg"`
	NotAfter string `json:"notAfter"`
}

// Result matches the JSON response schema in docs/04-SCANNER-SPEC.md §2.
type Result struct {
	Host        string           `json:"host"`
	Status      Status           `json:"status"`
	TLSVersion  *string          `json:"tlsVersion"`
	KexGroup    *string          `json:"kexGroup"`
	PQ          *bool            `json:"pq"`
	Certificate *CertificateInfo `json:"certificate"`
	CheckedAt   string           `json:"checkedAt"`
	Cached      bool             `json:"cached"`
	Detail      string           `json:"detail,omitempty"`
}

// Config configures a Scanner with optional test-injectable dependencies.
type Config struct {
	Resolver         guard.Resolver
	Dialer           Dialer
	Clock            func() time.Time
	DialTimeout      time.Duration
	HandshakeTimeout time.Duration
	ScanTimeout      time.Duration
}

// Scanner probes a host's TLS 1.3 X25519MLKEM768 capability using guard-enforced IP pinning.
type Scanner struct {
	resolver         guard.Resolver
	dialer           Dialer
	clock            func() time.Time
	dialTimeout      time.Duration
	handshakeTimeout time.Duration
	scanTimeout      time.Duration
}

// New creates a Scanner with safe production defaults for any unset fields.
func New(cfg Config) *Scanner {
	resolver := cfg.Resolver
	if resolver == nil {
		resolver = net.DefaultResolver
	}
	dialTimeout := cfg.DialTimeout
	if dialTimeout <= 0 {
		dialTimeout = DefaultDialTimeout
	}
	hsTimeout := cfg.HandshakeTimeout
	if hsTimeout <= 0 {
		hsTimeout = DefaultHandshakeTimeout
	}
	scanTimeout := cfg.ScanTimeout
	if scanTimeout <= 0 {
		scanTimeout = DefaultScanTimeout
	}
	dialer := cfg.Dialer
	if dialer == nil {
		dialer = &net.Dialer{Timeout: dialTimeout}
	}
	clk := cfg.Clock
	if clk == nil {
		clk = time.Now
	}

	return &Scanner{
		resolver:         resolver,
		dialer:           dialer,
		clock:            clk,
		dialTimeout:      dialTimeout,
		handshakeTimeout: hsTimeout,
		scanTimeout:      scanTimeout,
	}
}

// Scan validates host through the SSRF guard, resolves once, pins to a public IP on port 443,
// runs Probe A (PQ-only X25519MLKEM768) and if needed Probe B (classical baseline), and returns
// a sanitized Result. Malformed host syntax returns guard.ErrInvalidHost.
func (s *Scanner) Scan(ctx context.Context, rawHost string) (Result, error) {
	scanCtx, cancel := context.WithTimeout(ctx, s.scanTimeout)
	defer cancel()

	target, err := guard.ResolveAndSelect(scanCtx, rawHost, s.resolver)
	if err != nil {
		if errors.Is(err, guard.ErrInvalidHost) {
			return Result{}, guard.ErrInvalidHost
		}
		now := s.clock().UTC().Format(time.RFC3339)
		if errors.Is(err, guard.ErrBlockedHost) {
			safeHost := strings.TrimSuffix(strings.ToLower(strings.TrimSpace(rawHost)), ".")
			return Result{
				Host:      safeHost,
				Status:    StatusBlocked,
				CheckedAt: now,
				Detail:    DetailGuardRejected,
			}, nil
		}
		// DNS failure: rawHost already passed guard.ValidateHost syntax checks.
		safeHost, _ := guard.ValidateHost(rawHost)
		return Result{
			Host:      safeHost,
			Status:    StatusUnreachable,
			CheckedAt: now,
			Detail:    DetailDNSFailed,
		}, nil
	}

	// Probe A: TLS 1.3 with X25519MLKEM768 only.
	probeACfg := &tls.Config{
		MinVersion:       tls.VersionTLS13,
		CurvePreferences: []tls.CurveID{tls.X25519MLKEM768},
		ServerName:       target.Host,
		NextProtos:       []string{"h2", "http/1.1"},
		// InsecureSkipVerify is intentional: the scanner measures TLS key-exchange
		// capability only, not PKI trust. Peer certificate fields are extracted
		// for informational display, and no application data is ever sent.
		InsecureSkipVerify: true,
	}

	stateA, dialErrA, hsErrA := s.probe(scanCtx, target, probeACfg)
	now := s.clock().UTC().Format(time.RFC3339)
	if dialErrA != nil {
		return Result{
			Host:      target.Host,
			Status:    StatusUnreachable,
			CheckedAt: now,
			Detail:    classifyDialError(dialErrA),
		}, nil
	}
	if hsErrA == nil && stateA.Version == tls.VersionTLS13 && stateA.CurveID == tls.X25519MLKEM768 {
		ver := tlsVersionString(stateA.Version)
		grp := "X25519MLKEM768"
		pq := true
		return Result{
			Host:        target.Host,
			Status:      StatusPQHybrid,
			TLSVersion:  &ver,
			KexGroup:    &grp,
			PQ:          &pq,
			Certificate: extractCertInfo(stateA),
			CheckedAt:   now,
		}, nil
	}

	// Probe B: Classical baseline (TLS 1.2+, X25519 / P-256).
	probeBCfg := &tls.Config{
		MinVersion:       tls.VersionTLS12,
		CurvePreferences: []tls.CurveID{tls.X25519, tls.CurveP256},
		ServerName:       target.Host,
		NextProtos:       []string{"h2", "http/1.1"},
		// InsecureSkipVerify is intentional: key-exchange capability probe only.
		InsecureSkipVerify: true,
	}

	stateB, dialErrB, hsErrB := s.probe(scanCtx, target, probeBCfg)
	now = s.clock().UTC().Format(time.RFC3339)
	if dialErrB != nil {
		return Result{
			Host:      target.Host,
			Status:    StatusUnreachable,
			CheckedAt: now,
			Detail:    classifyDialError(dialErrB),
		}, nil
	}
	if hsErrB == nil {
		ver := tlsVersionString(stateB.Version)
		pq := false
		var grpPtr *string
		if grp := curveName(stateB.CurveID); grp != "" {
			grpPtr = &grp
		}
		return Result{
			Host:        target.Host,
			Status:      StatusClassical,
			TLSVersion:  &ver,
			KexGroup:    grpPtr,
			PQ:          &pq,
			Certificate: extractCertInfo(stateB),
			CheckedAt:   now,
		}, nil
	}

	// Both Probe A and Probe B connected via TCP, then failed TLS handshake.
	status, detail := classifyHandshakeFailure(hsErrA, hsErrB)
	var pqPtr *bool
	if status == StatusNoTLS {
		pqFalse := false
		pqPtr = &pqFalse
	}
	return Result{
		Host:      target.Host,
		Status:    status,
		PQ:        pqPtr,
		CheckedAt: now,
		Detail:    detail,
	}, nil
}

func (s *Scanner) probe(ctx context.Context, target guard.ResolvedTarget, tlsCfg *tls.Config) (tls.ConnectionState, error, error) {
	dialCtx, dialCancel := context.WithTimeout(ctx, s.dialTimeout)
	rawConn, err := s.dialer.DialContext(dialCtx, "tcp", target.AddrPort())
	dialCancel()
	if err != nil {
		return tls.ConnectionState{}, err, nil
	}

	tlsConn := tls.Client(rawConn, tlsCfg)
	defer tlsConn.Close()

	hsCtx, hsCancel := context.WithTimeout(ctx, s.handshakeTimeout)
	defer hsCancel()

	if err := tlsConn.HandshakeContext(hsCtx); err != nil {
		return tls.ConnectionState{}, nil, err
	}
	return tlsConn.ConnectionState(), nil, nil
}

func classifyDialError(err error) string {
	if errors.Is(err, context.DeadlineExceeded) {
		return DetailConnectTimeout
	}
	var netErr net.Error
	if errors.As(err, &netErr) && netErr.Timeout() {
		return DetailConnectTimeout
	}
	var sysErr *os.SyscallError
	if errors.As(err, &sysErr) && errors.Is(sysErr.Err, syscall.ECONNREFUSED) {
		return DetailConnectRefused
	}
	if strings.Contains(strings.ToLower(err.Error()), "refused") {
		return DetailConnectRefused
	}
	return DetailConnectFailed
}

func isRemoteTLSAlert(err error) bool {
	if err == nil {
		return false
	}
	var alertErr tls.AlertError
	if errors.As(err, &alertErr) {
		return true
	}
	var opErr *net.OpError
	return errors.As(err, &opErr) && opErr.Op == "remote error"
}

func classifyHandshakeFailure(errA, errB error) (Status, string) {
	// If either probe saw a peer-sent TLS alert, classify as error/tls_alert.
	if isRemoteTLSAlert(errB) || isRemoteTLSAlert(errA) {
		return StatusError, DetailTLSAlert
	}

	// Plain/non-TLS responses (RecordHeaderError, immediate EOF, or echoed ClientHello
	// producing "tls: received unexpected handshake message of type *tls.clientHelloMsg...").
	var recErr tls.RecordHeaderError
	if errors.As(errB, &recErr) || errors.As(errA, &recErr) {
		return StatusNoTLS, DetailNotTLS
	}
	if isTimeoutError(errB) || isTimeoutError(errA) {
		return StatusUnreachable, DetailConnectTimeout
	}
	if errors.Is(errB, io.EOF) || errors.Is(errB, io.ErrUnexpectedEOF) {
		return StatusNoTLS, DetailNotTLS
	}
	if strings.Contains(errB.Error(), "unexpected handshake message") {
		return StatusNoTLS, DetailNotTLS
	}

	return StatusError, DetailScanError
}

func isTimeoutError(err error) bool {
	if err == nil {
		return false
	}
	if errors.Is(err, context.DeadlineExceeded) {
		return true
	}
	var netErr net.Error
	return errors.As(err, &netErr) && netErr.Timeout()
}

func tlsVersionString(v uint16) string {
	switch v {
	case tls.VersionTLS13:
		return "TLS1.3"
	case tls.VersionTLS12:
		return "TLS1.2"
	case tls.VersionTLS11:
		return "TLS1.1"
	case tls.VersionTLS10:
		return "TLS1.0"
	default:
		return "unknown"
	}
}

func curveName(id tls.CurveID) string {
	switch id {
	case tls.X25519MLKEM768:
		return "X25519MLKEM768"
	case tls.X25519:
		return "X25519"
	case tls.CurveP256:
		return "P-256"
	case tls.CurveP384:
		return "P-384"
	case tls.CurveP521:
		return "P-521"
	default:
		return ""
	}
}

func extractCertInfo(state tls.ConnectionState) *CertificateInfo {
	if len(state.PeerCertificates) == 0 {
		return nil
	}
	leaf := state.PeerCertificates[0]
	var keyType string
	switch leaf.PublicKeyAlgorithm {
	case x509.ECDSA:
		keyType = "ECDSA"
	case x509.RSA:
		keyType = "RSA"
	case x509.Ed25519:
		keyType = "Ed25519"
	case x509.DSA:
		keyType = "DSA"
	default:
		keyType = "Unknown"
	}
	return &CertificateInfo{
		KeyType:  keyType,
		SigAlg:   leaf.SignatureAlgorithm.String(),
		NotAfter: leaf.NotAfter.UTC().Format(time.RFC3339),
	}
}
