export const DEFAULT_RECOVERY_SETTINGS = {
  minimumChecks: 3,
  stabilizationMinutes: 180,
  requireConfirmation: false,
  hold: false,
};

export const REGIONALIZATION_SERVICES = ['search', 'maps', 'youtube', 'gemini'];
const WAN_IDS = ['wan0', 'wan1'];

function boundedInteger(value, minimum, maximum, fallback) {
  const number = Number(value);
  return value !== '' && value != null && Number.isInteger(number) && number >= minimum && number <= maximum
    ? number
    : fallback;
}

export function normalizeRecoverySettings(input = {}, current = DEFAULT_RECOVERY_SETTINGS) {
  return {
    minimumChecks: boundedInteger(input?.minimumChecks, 2, 24, current.minimumChecks),
    stabilizationMinutes: boundedInteger(input?.stabilizationMinutes, 0, 1440, current.stabilizationMinutes),
    requireConfirmation: input?.requireConfirmation === undefined
      ? current.requireConfirmation : input.requireConfirmation === true,
    hold: input?.hold === undefined ? current.hold : input.hold === true,
  };
}

export function emptyGoogleRecovery(status = 'waiting') {
  return {
    status,
    firstAt: '',
    lastAt: '',
    consecutive: 0,
    paths: {},
    stable: false,
    confirmation: null,
  };
}

export function observeGoogleRecovery(policy, probes, { scheduled = true } = {}) {
  const previous = policy.recovery || emptyGoogleRecovery();
  const current = WAN_IDS.map((id) => probes.find((probe) => (
    probe.id === id && probe.ok && !probe.reusedLastKnown && probe.countryCode
    && probe.ifname && Number.isFinite(Date.parse(probe.detectedAt))
  )));
  if (current.some((probe) => probe && probe.countryCode !== policy.preferredCountryCode)) {
    return emptyGoogleRecovery('country_mismatch');
  }
  if (current.some((probe) => !probe) || current[0].ifname === current[1].ifname) {
    return scheduled ? emptyGoogleRecovery('incomplete') : previous;
  }

  const measuredAt = Math.max(...current.map((probe) => Date.parse(probe.detectedAt)));
  const lastAt = Date.parse(previous.lastAt);
  const gap = measuredAt - lastAt;
  const pathChanged = current.some((probe) => {
    const last = previous.paths?.[probe.id];
    return last && (last.ifname !== probe.ifname
      || last.wanAddress !== (probe.wanAddress || '')
      || (last.publicIp && probe.publicIp && last.publicIp !== probe.publicIp));
  });
  const intervalMs = policy.intervalMinutes * 60_000;
  const continued = !pathChanged && (!Number.isFinite(lastAt) || (gap >= 0 && gap <= intervalMs * 1.5));
  const recovery = continued ? previous : emptyGoogleRecovery();
  const paths = Object.fromEntries(current.map((probe) => [probe.id, {
    ifname: probe.ifname,
    wanAddress: probe.wanAddress || '',
    publicIp: probe.publicIp || recovery.paths?.[probe.id]?.publicIp || '',
  }]));
  if (!policy.enabled || !policy.temporaryRoutingActive) {
    return { ...emptyGoogleRecovery('inactive'), paths, confirmation: recovery.confirmation };
  }
  if (!scheduled || (continued && gap === 0)) {
    return { ...recovery, paths };
  }

  const checkedAt = new Date(measuredAt).toISOString();
  const firstAt = recovery.firstAt || checkedAt;
  const consecutive = recovery.consecutive + 1;
  const settings = policy.recoverySettings || DEFAULT_RECOVERY_SETTINGS;
  const stable = consecutive >= settings.minimumChecks
    && measuredAt - Date.parse(firstAt) >= settings.stabilizationMinutes * 60_000;
  const confirmation = recovery.confirmation;
  const status = settings.hold
    ? 'held'
    : !stable
      ? 'stabilizing'
      : settings.requireConfirmation && confirmation?.firstAt !== firstAt
        ? 'awaiting_confirmation'
        : 'ready';
  return { status, firstAt, lastAt: checkedAt, consecutive, paths, stable, confirmation };
}
