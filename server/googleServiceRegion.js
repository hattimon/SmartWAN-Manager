import { execCommand } from './sshClient.js';
import { shellQuote } from './smartwanConfig.js';

const YOUTUBE_URL = 'https://www.youtube.com/';
const RESULT_MARKER = '\n__SMARTWAN_YOUTUBE_HTTP__:';

export function youtubeRegionFromPage(html) {
  for (const script of String(html).matchAll(/\bytcfg\.set\((\{[\s\S]*?\})\);/g)) {
    try {
      const { GL } = JSON.parse(script[1]);
      if (/^[A-Z]{2}$/.test(GL || '')) return GL;
    } catch {
      // Other inline scripts can contain non-JSON JavaScript.
    }
  }
  return '';
}

export async function probeYoutubeRegion(settings, wan) {
  const unavailable = { id: wan.id, ifname: wan.ifname, ok: false, countryCode: '' };
  if (!wan.ifname) return unavailable;
  const userAgent = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
  const script = [
    'PATH=/opt/bin:/usr/sbin:/usr/bin:/sbin:/bin',
    `curl --ipv4 --silent --show-error --noproxy '*' --max-time 10 --max-filesize 2097152 --interface ${shellQuote(wan.ifname)} --user-agent ${shellQuote(userAgent)} --write-out '\n__SMARTWAN_YOUTUBE_HTTP__:%{http_code} %{local_ip}' ${shellQuote(YOUTUBE_URL)}`,
  ].join('\n');
  try {
    const response = await execCommand(settings, 'sh -s', { timeoutMs: 14_000, stdin: script });
    const split = response.stdout.lastIndexOf(RESULT_MARKER);
    if (response.code !== 0 || split < 0) return unavailable;
    const status = response.stdout.slice(split + RESULT_MARKER.length).trim().split(/\s+/);
    // The local socket address verifies the bound WAN before upstream NAT.
    if (status[0] !== '200' || (wan.wanAddress && status[1] !== wan.wanAddress)) return unavailable;
    const countryCode = youtubeRegionFromPage(response.stdout.slice(0, split));
    if (!countryCode) return unavailable;
    return {
      ...unavailable,
      ok: true,
      countryCode,
      detectedAt: new Date().toISOString(),
    };
  } catch {
    return unavailable;
  }
}

export function evaluateYoutubeRegion(probes, expectedCountryCode) {
  const wans = ['wan0', 'wan1'].map((id) => probes.find((probe) => probe.id === id));
  const complete = wans.every((wan) => (
    wan?.ok && wan.ifname && /^[A-Z]{2}$/.test(wan.countryCode || '')
  )) && wans[0].ifname !== wans[1].ifname;
  const mismatch = complete && wans.some((wan) => wan.countryCode !== expectedCountryCode);
  return { complete, mismatch, matches: complete && !mismatch };
}
