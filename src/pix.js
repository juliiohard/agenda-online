// Gera o "Pix copia e cola" (BR Code estático) seguindo o padrão EMV do Banco Central.
// Não depende de banco nem de intermediário: o dinheiro cai direto na chave informada.

const field = (id, value) => `${id}${String(value.length).padStart(2, "0")}${value}`;

/** CRC16-CCITT (polinômio 0x1021, valor inicial 0xFFFF), exigido no campo 63. */
export function crc16(text) {
  let crc = 0xffff;
  for (const byte of Buffer.from(text, "utf8")) {
    crc ^= byte << 8;
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}

/** Remove acentos e caracteres que alguns bancos recusam. */
const plain = (s, max) =>
  String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^A-Za-z0-9 .\-]/g, "").trim().slice(0, max);

/** Deixa a chave no formato que o Pix espera, conforme o tipo. */
export function normalizePixKey(type, key) {
  const k = String(key || "").trim();
  const digits = k.replace(/\D/g, "");
  switch (type) {
    case "cpf": return digits.length === 11 ? digits : null;
    case "cnpj": return digits.length === 14 ? digits : null;
    case "telefone": {
      const d = digits.startsWith("55") && digits.length >= 12 ? digits : "55" + digits;
      return d.length === 12 || d.length === 13 ? "+" + d : null;
    }
    case "email": return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(k) && k.length <= 77 ? k.toLowerCase() : null;
    case "aleatoria": return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(k) ? k.toLowerCase() : null;
    default: return null;
  }
}

/**
 * @param {{key:string, name:string, city:string, amountCents:number, txid?:string, description?:string}} p
 */
export function pixCopyPaste({ key, name, city, amountCents, txid = "***", description = "" }) {
  const account = field("00", "br.gov.bcb.pix") + field("01", key) + (description ? field("02", plain(description, 40)) : "");
  const payload =
    field("00", "01") +
    field("26", account) +
    field("52", "0000") +
    field("53", "986") +
    (amountCents > 0 ? field("54", (amountCents / 100).toFixed(2)) : "") +
    field("58", "BR") +
    field("59", plain(name, 25) || "RECEBEDOR") +
    field("60", plain(city, 15) || "BRASIL") +
    field("62", field("05", String(txid).replace(/[^A-Za-z0-9]/g, "").slice(0, 25) || "***")) +
    "6304";
  return payload + crc16(payload);
}
