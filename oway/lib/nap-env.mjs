// Nạp .env vào process.env — không cần thư viện ngoài.
//
// Vì sao tự viết: `dotenv` là một dependency chỉ để đọc một tệp văn bản. Định
// dạng đủ dùng: KEY=value, bỏ qua dòng trống và dòng bắt đầu bằng #, giá trị
// trong ngoặc kép được giữ nguyên (kể cả khoảng trắng), và "\n" trong giá trị
// được đổi thành xuống dòng thật — cần cho PEM dán một dòng.
//
// Không ghi đè biến đã có trong môi trường: env thật (PaaS, PowerShell) thắng .env.
import fs from 'node:fs';
import path from 'node:path';

export function napEnv(goc) {
  const tep = path.join(goc, '.env');
  let raw;
  try {
    raw = fs.readFileSync(tep, 'utf8');
  } catch {
    return { daNap: 0, tep: null };
  }

  let daNap = 0;
  for (const dongTho of raw.split(/\r?\n/)) {
    const dong = dongTho.trim();
    if (!dong || dong.startsWith('#')) continue;

    const i = dong.indexOf('=');
    if (i <= 0) continue;

    const khoa = dong.slice(0, i).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(khoa)) continue;

    let giaTri = dong.slice(i + 1).trim();
    if (
      (giaTri.startsWith('"') && giaTri.endsWith('"') && giaTri.length >= 2) ||
      (giaTri.startsWith("'") && giaTri.endsWith("'") && giaTri.length >= 2)
    ) {
      giaTri = giaTri.slice(1, -1);
    }
    // PEM dán một dòng: "\n" phải thành xuống dòng thật thì crypto mới đọc được.
    if (giaTri.includes('\\n')) giaTri = giaTri.replace(/\\n/g, '\n');

    if (process.env[khoa] === undefined) {
      process.env[khoa] = giaTri;
      daNap++;
    }
  }
  return { daNap, tep };
}
