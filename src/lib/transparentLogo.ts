/**
 * Pre-processed transparent Nexora Education logo helper.
 * The logo PNGs under /public are generated directly from the original brand
 * artwork with crisp alpha transparency and zero client-side canvas lag.
 */

export function getTransparentLogoUrl(_originalSrc?: string): Promise<string> {
  return Promise.resolve('/nexora-mark.png');
}
