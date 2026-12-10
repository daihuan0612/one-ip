import { locale } from "@/i18n";

const LANGUAGES = ["en", "zh-Hans"];

let index: Map<string, string> | undefined;

/**
 * 名称 → ISO 3166-1 alpha-2。ipbot 给中文地名、ip.guide 给英文全称，
 * 两种写法都要能落到国旗上，所以按当前支持的显示语言各建一份索引。
 * 26×26 个代码穷举一次（首屏几毫秒），不硬编码国家表。
 */
function nameIndex() {
  if (index) return index;
  const built = new Map<string, string>();
  for (const language of LANGUAGES) {
    let display: Intl.DisplayNames;
    try {
      display = new Intl.DisplayNames([language], { type: "region" });
    } catch {
      continue;
    }
    for (let first = 65; first <= 90; first += 1)
      for (let second = 65; second <= 90; second += 1) {
        const code = String.fromCharCode(first, second);
        const label = display.of(code);
        if (label && label !== code)
          built.set(label.trim().toLowerCase(), code.toLowerCase());
      }
  }
  index = built;
  return built;
}

/** Accepts an ISO code or a country name in any language the site renders. */
export function countryCode(value?: string) {
  const trimmed = value?.trim();
  if (!trimmed) return undefined;
  return /^[a-z]{2}$/i.test(trimmed)
    ? trimmed.toLowerCase()
    : nameIndex().get(trimmed.toLowerCase());
}

/** Localized country name for an ISO 3166-1 alpha-2 code. */
export function countryName(code?: string) {
  const country = countryCode(code);
  if (!country) return undefined;
  try {
    return new Intl.DisplayNames([locale], { type: "region" }).of(
      country.toUpperCase(),
    );
  } catch {
    return country.toUpperCase();
  }
}
