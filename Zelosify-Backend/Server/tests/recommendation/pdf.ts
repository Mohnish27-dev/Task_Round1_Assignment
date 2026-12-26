export function resumePdf(stream = "BT /F1 12 Tf 60 740 Td (5 years experience in TS NodeJS PostgreSQL AWS) Tj ET") {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    "<< /Length " + stream.length + " >>\nstream\n" + stream + "\nendstream",
  ];
  let file = "%PDF-1.4\n";
  let table = "xref\n0 6\n0000000000 65535 f \n";
  objects.forEach((obj, i) => {
    table += String(file.length).padStart(10, "0") + " 00000 n \n";
    file += (i + 1) + " 0 obj\n" + obj + "\nendobj\n";
  });
  file += table + "trailer\n<< /Root 1 0 R /Size 6 >>\nstartxref\n" + file.length + "\n%%EOF";
  return Buffer.from(file);
}
