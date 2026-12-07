# syntax=docker/dockerfile:1

ARG GO_VERSION=1.27
FROM golang:${GO_VERSION}-alpine AS builder

WORKDIR /src

COPY go.mod ./
RUN go mod download

COPY . .

ARG VERSION=0.1.0
RUN CGO_ENABLED=0 GOOS=linux go build \
    -trimpath \
    -ldflags="-s -w -X main.Version=${VERSION}" \
    -o /out/scanner \
    ./cmd/scanner

FROM gcr.io/distroless/static-debian12:nonroot

COPY --from=builder /out/scanner /scanner

USER nonroot:nonroot

ENV PORT=8080
EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
    CMD ["/scanner", "-healthcheck"]

ENTRYPOINT ["/scanner"]
