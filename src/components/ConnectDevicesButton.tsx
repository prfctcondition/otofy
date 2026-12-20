import React, { useState, useRef, useEffect } from 'react';
import { Monitor, Smartphone, Globe, Speaker, Check } from 'lucide-react';
import { useConnectStore, type ConnectPlatform } from '../store/connectStore';

function DeviceIcon({ platform, size = 14 }: { platform: ConnectPlatform; size?: number }) {
  if (platform === 'android' || platform === 'ios') return <Smartphone size={size} />;
  if (platform === 'web') return <Globe size={size} />;
  return <Monitor size={size} />;
}

export const ConnectDevicesButton: React.FC = () => {
  const snapshot = useConnectStore((s) => s.snapshot);
  const transferPlayback = useConnectStore((s) => s.transferPlayback);

  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, [open]);

  const devices = snapshot?.devices || [];
  // Only show the device switcher button when MORE THAN 1 device is connected
  if (devices.length <= 1) return null;

  const activeIsRemote = Boolean(
    snapshot && snapshot.activeDeviceId !== snapshot.localDeviceId
  );

  return (
    <div ref={containerRef} className="relative shrink-0">
      <button
        type="button"
        id="player-connect-devices-btn"
        onClick={() => setOpen((v) => !v)}
        className={`p-1.5 rounded-full transition-colors cursor-pointer ${
          activeIsRemote || open
            ? 'text-[#142347] dark:text-white bg-black/[0.08] dark:bg-white/[0.18]'
            : 'hover:text-[#142347] dark:hover:text-white hover:bg-white/60 dark:hover:bg-white/10'
        }`}
        title="Otofy Connect — Switch playback device"
        aria-label="Connect to a device"
      >
        <Speaker size={16} />
      </button>

      {open && (
        <div className="absolute bottom-full right-0 mb-2.5 w-64 rounded-2xl p-2 bg-white/95 dark:bg-[#0E0E11]/95 border border-black/[0.08] dark:border-white/15 shadow-[0_18px_40px_-8px_rgba(15,23,42,0.22)] dark:shadow-[0_18px_40px_-8px_rgba(0,0,0,0.9)] backdrop-blur-2xl z-[100]">
          <div className="px-2.5 py-1.5 mb-1 flex items-center justify-between border-b border-black/[0.06] dark:border-white/10">
            <span className="text-[11px] font-extrabold text-[#142347] dark:text-white tracking-tight">
              Play on device
            </span>
            <span className="text-[10px] font-bold text-[#64748B] dark:text-white/55 tabular-nums">
              {devices.length}
            </span>
          </div>

          <div className="space-y-0.5 max-h-60 overflow-y-auto">
            {devices.map((d) => {
              const active = d.isActive;
              return (
                <button
                  key={d.deviceId}
                  type="button"
                  onClick={() => {
                    void transferPlayback(d.deviceId);
                    setOpen(false);
                  }}
                  className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-left transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#142347]/[0.08] dark:bg-white/[0.12] text-[#142347] dark:text-white'
                      : 'hover:bg-black/[0.04] dark:hover:bg-white/[0.06] text-[#334155] dark:text-white/80'
                  }`}
                >
                  <span
                    className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                      active
                        ? 'bg-[#142347] text-white dark:bg-white dark:text-black'
                        : 'bg-black/[0.05] dark:bg-white/[0.08]'
                    }`}
                  >
                    <DeviceIcon platform={d.platform} size={14} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-bold truncate">{d.name}</div>
                    <div className="text-[10px] text-[#64748B] dark:text-white/50 truncate">
                      {d.isLocal ? 'This computer' : d.platform.toUpperCase()}
                      {active ? ' · Active' : ''}
                    </div>
                  </div>
                  {active && <Check size={14} className="shrink-0 text-[#142347] dark:text-white" strokeWidth={2.5} />}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
