import type { RoleId } from "./roles";

// Тестові користувачі для розробки. Паролі описано в CREDENTIALS.md; тут лише SHA-256 хеші.
// Генерація: sha256("<пароль>"). Не використовувати в продакшені.
export interface SeedUser {
  id: string;
  name: string;
  email: string;
  role: RoleId; // базова роль; адміністратор може змінити її в «Користувачі і ролі»
  passwordSha256: string;
  mfaCode?: string; // тестовий код другого фактора (тільки для dev)
}

export const SEED_USERS: SeedUser[] = [
  { id: "u-admin", name: "Олена Ковальчук", email: "admin@fp.test", role: "admin", passwordSha256: "c86332c3e0eb088d51c3d8c35b748b5962900582e90132b024be97520c8375ab", mfaCode: "482913" },
  { id: "u-op", name: "Марко Шевченко", email: "operator@fp.test", role: "operator", passwordSha256: "c6e8a08b7e9a46a0315eb2804bf796d33bc51f59ed490fc481d7c2c9eae885f9", mfaCode: "319275" },
  { id: "u-sup", name: "Ірина Бондаренко", email: "support@fp.test", role: "support", passwordSha256: "4b38ab31687e4b8eea64fd094fe767a15bb06fccce6f1d85c4dd49fec8a18c38" },
  { id: "u-kb", name: "Денис Лисенко", email: "kb@fp.test", role: "kb_curator", passwordSha256: "99b66e13f221bfb877af6bad5350f5bcfbcd0f9425c2e24f4e2f5a5471d4a0cd" },
  { id: "u-an", name: "Софія Мельник", email: "analyst@fp.test", role: "analyst", passwordSha256: "7f2c4b64d77cb68c373656a78fabf064ac689b54d5994d5a8df8172e370f2d3a" },
  { id: "u-ops", name: "Андрій Гончар", email: "ops@fp.test", role: "ops", passwordSha256: "9a6803e8d8c0aa3c666c481a28d381b4ac79477c0b74b47b6131773cc8461d71", mfaCode: "705518" },
  { id: "u-tech", name: "Павло Ткачук", email: "tech@fp.test", role: "tech_support", passwordSha256: "0204fbffd3d4fa078f3b66574f888d9760195e36d674d6912884c5f432e4ed5e", mfaCode: "332025" },
];
