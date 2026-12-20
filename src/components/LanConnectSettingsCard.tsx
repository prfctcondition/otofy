import React from 'react';
import { Wifi, Copy, RefreshCw, ShieldOff, Monitor, Smartphone, Globe } from 'lucide-react';
import { useConnectStore } from '../store/connectStore';
import { useToastStore } from '../store/toastStore';

export const LanConnectSettingsCard: React.FC = () => {
  const snapshot = useConnectStore((s) => s.snapshot);
  const setEnabled = useConnectStore((s) => s.setEnabled);
  const regeneratePin = useConnectStore((s) => s.regeneratePin);
  const revokeDevices = useConnectStore((s) => s.revokeDevices);

  if (!snapshot) return null;

  const connectedRemoteCount = snapshot.devices.filter((d) => !d.isLocal).length;

  const handleCopyUrl = async () => {
    if (!snapshot.connectUrl) return;
    try {
      await navigator.clipboard.writeText(snapshot.connectUrl);
      useToastStore.getState().success('Otofy Connect', 'Wi-Fi URL copied');
    } catch {
      useToastStore.getState().info('Otofy Connect', snapshot.connectUrl);
    }
  };

  return (
    <div className="p-5 rounded-2xl bg-white/75 dark:bg-white/[0.03] border border-white/90 dark:border-white/10 shadow-[0_6px_20px_-6px_rgba(15,23,42,0.08)] dark:shadow-none">
      <div className="flex items-start justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="mt-0.5 text-[#142347] dark:text-white">
            <Wifi size={18} />
          </div>
          <div>
            <h3 className="text-sm font-bold text-[#142347] dark:text-white">
              Local Wi-Fi Control (Otofy Connect)
            </h3>
            <p className="text-xs text-[#64748B] dark:text-white/60 mt-0.5 leading-relaxed">
              Control desktop playback from your phone over Wi-Fi and transfer audio seamlessly between devices.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => void setEnabled(!snapshot.enabled)}
          className={`w-11 h-6 rounded-full p-0.5 transition-colors cursor-pointer shrink-0 ${
            snapshot.enabled
              ? 'bg-[#142347] dark:bg-white'
              : 'bg-slate-300 dark:bg-white/20'
          }`}
          aria-label="Toggle local Wi-Fi control server"
        >
          <div
            className={`w-5 h-5 rounded-full bg-white dark:bg-black shadow-sm transition-transform ${
              snapshot.enabled ? 'translate-x-5' : 'translate-x-0'
            }`}
          />
        </button>
      </div>

      {snapshot.enabled && snapshot.running && (
        <div className="mt-4 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-black/[0.03] dark:bg-white/[0.05] border border-black/[0.05] dark:border-white/[0.08]">
            <div className="text-xs text-[#475569] dark:text-white/75">
              <span className="font-semibold">Address: </span>
              <span className="font-mono font-bold text-[#142347] dark:text-white">
                {snapshot.connectUrl || `http://127.0.0.1:${snapshot.port}`}
              </span>
              <span className="ml-2 text-[#64748B] dark:text-white/50">
                · {connectedRemoteCount} connected
              </span>
            </div>

            <button
              type="button"
              onClick={() => void handleCopyUrl()}
              className="px-2.5 py-1 rounded-lg bg-white/90 dark:bg-white/10 hover:bg-white dark:hover:bg-white/20 border border-black/[0.06] dark:border-white/10 text-[11px] font-bold text-[#142347] dark:text-white flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              <Copy size={12} />
              <span>Copy URL</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-black/[0.03] dark:bg-white/[0.05] border border-black/[0.05] dark:border-white/[0.08]">
            <div className="flex items-center gap-2 text-xs text-[#475569] dark:text-white/75">
              <span className="font-semibold">Pairing PIN:</span>
              <span className="font-mono text-sm font-extrabold tracking-[0.2em] text-[#142347] dark:text-white">
                {snapshot.pairingPin}
              </span>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => void regeneratePin()}
                className="px-2.5 py-1 rounded-lg bg-white/90 dark:bg-white/10 hover:bg-white dark:hover:bg-white/20 border border-black/[0.06] dark:border-white/10 text-[11px] font-bold text-[#142347] dark:text-white flex items-center gap-1 cursor-pointer transition-colors"
              >
                <RefreshCw size={11} />
                <span>New PIN</span>
              </button>

              {snapshot.pairedDevicesCount > 0 && (
                <button
                  type="button"
                  onClick={() => void revokeDevices()}
                  className="px-2.5 py-1 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/20 text-[11px] font-bold text-rose-600 dark:text-rose-400 flex items-center gap-1 cursor-pointer transition-colors"
                >
                  <ShieldOff size={11} />
                  <span>Revoke ({snapshot.pairedDevicesCount})</span>
                </button>
              )}
            </div>
          </div>

          {connectedRemoteCount > 0 && (
            <div className="flex flex-wrap gap-1.5 pt-1">
              {snapshot.devices
                .filter((d) => !d.isLocal)
                .map((d) => (
                  <div
                    key={d.deviceId}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#142347]/[0.06] dark:bg-white/[0.08] text-[11px] font-semibold text-[#142347] dark:text-white"
                  >
                    {d.platform === 'android' || d.platform === 'ios' ? (
                      <Smartphone size={11} />
                    ) : d.platform === 'web' ? (
                      <Globe size={11} />
                    ) : (
                      <Monitor size={11} />
                    )}
                    <span>{d.name}</span>
                  </div>
                ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
