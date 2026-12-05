import { FleetError } from './exec';
import { type Host, OPT_IN_LAYERS, type OptInLayer } from './host';
import type { Arch, Os } from './platform';

export type Layer = 'base' | 'linux' | 'macos' | 'macos-x64' | OptInLayer;

/** What an opt-in layer needs of the machine it lands on. */
const OPT_IN_SUPPORT: Record<OptInLayer, { os: Os; arch?: Arch }> = {
  nvidia: { os: 'linux', arch: 'x64' },
  docker: { os: 'linux' },
};

/**
 * The layers a host applies, in the order their configs combine: base, the OS's
 * own, then the host's opt-ins. An opt-in the machine cannot take is an error,
 * not a silent omission.
 */
export function selectLayers(
  machine: { os: Os; arch: Arch },
  host: Host,
): Layer[] {
  const layers: Layer[] = ['base', machine.os];
  if (machine.os === 'macos' && machine.arch === 'x64')
    layers.push('macos-x64');
  const chosen = new Set(host.layers ?? []);
  for (const name of OPT_IN_LAYERS) {
    if (!chosen.has(name)) continue;
    const support = OPT_IN_SUPPORT[name];
    if (
      support.os !== machine.os ||
      (support.arch && support.arch !== machine.arch)
    ) {
      const where = support.arch ? `${support.os} ${support.arch}` : support.os;
      throw new FleetError(
        `layer "${name}" is for ${where} hosts only, and this host is ${machine.os} ${machine.arch}`,
      );
    }
    layers.push(name);
  }
  return layers;
}
