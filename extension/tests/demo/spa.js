document.getElementById("next-step-btn")?.addEventListener("click", () => {
  const host = document.getElementById("step-2-host");
  if (!host || host.childElementCount > 0) return;

  const heading = document.createElement("h2");
  heading.textContent = "Step 2: Identity & Bank Details";

  const lbl1 = document.createElement("label");
  lbl1.setAttribute("for", "spa-aadhaar");
  lbl1.textContent = "Aadhaar Number";

  const inp1 = document.createElement("input");
  inp1.id = "spa-aadhaar";
  inp1.name = "aadhaar_number";
  inp1.type = "text";

  const lbl2 = document.createElement("label");
  lbl2.setAttribute("for", "spa-ifsc");
  lbl2.textContent = "Bank IFSC Code";

  const inp2 = document.createElement("input");
  inp2.id = "spa-ifsc";
  inp2.name = "ifsc_code";
  inp2.type = "text";

  host.append(heading, lbl1, inp1, lbl2, inp2);
});
