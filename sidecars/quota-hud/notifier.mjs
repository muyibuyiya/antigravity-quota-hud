import { spawn } from 'node:child_process';

const LOW_QUOTA_COOLDOWN_MS = 30 * 60 * 1000;

export function resolveLang(setting = 'auto') {
  if (setting === 'zh-CN' || setting === 'en') return setting;
  try {
    const sys = Intl.DateTimeFormat().resolvedOptions().locale || '';
    return sys.toLowerCase().startsWith('zh') ? 'zh-CN' : 'en';
  } catch {
    return 'en';
  }
}

function sanitizePsString(str) {
  return String(str || '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/'/g, "''")
    .slice(0, 180);
}

export function sendWindowsNotification(title, message, iconType = 'Info') {
  if (process.platform !== 'win32') return;
  const safeTitle = sanitizePsString(title);
  const safeMsg = sanitizePsString(message);
  const safeIcon = ['Info', 'Warning', 'Error'].includes(iconType) ? iconType : 'Info';

  const script = `
    Add-Type -AssemblyName System.Windows.Forms, System.Drawing
    $n = New-Object System.Windows.Forms.NotifyIcon
    $n.Icon = [System.Drawing.SystemIcons]::Information
    $n.Visible = $true
    $n.BalloonTipTitle = '${safeTitle}'
    $n.BalloonTipText = '${safeMsg}'
    $n.BalloonTipIcon = [System.Windows.Forms.ToolTipIcon]::${safeIcon}
    $n.ShowBalloonTip(4500)
    Start-Sleep -Milliseconds 5000
    $n.Dispose()
  `;

  try {
    const child = spawn('powershell.exe', ['-NoProfile', '-WindowStyle', 'Hidden', '-Command', script], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    });
    child.unref();
  } catch {
    // Non-fatal
  }
}

export function createNotifier() {
  const lastLowNotifyAt = new Map();
  const lastKnownPct = new Map();

  function localizeBucket(bucket, lang) {
    const id = String(bucket.bucketId || '').toLowerCase();
    const isGemini = id.includes('gemini');
    const prefix = isGemini ? 'Gemini' : 'Claude/GPT';
    const is5h = id.includes('5h') || bucket.window === '5h';
    if (lang === 'zh-CN') {
      return `${prefix} ${is5h ? '5小时额度' : '每周额度'}`;
    }
    return `${prefix} ${is5h ? '5h Limit' : 'Weekly Limit'}`;
  }

  function evaluate(snap, settings) {
    if (!snap?.ok || !Array.isArray(snap.groups)) return;
    const now = Date.now();
    const lang = resolveLang(settings?.language);
    const danger = Number(settings?.dangerThreshold ?? 20);

    for (const grp of snap.groups) {
      for (const b of grp.buckets || []) {
        if (!b.bucketId || b.disabled || typeof b.remainingPercent !== 'number') continue;
        const pct = b.remainingPercent;
        const prevPct = lastKnownPct.get(b.bucketId);
        lastKnownPct.set(b.bucketId, pct);

        if (settings?.notifyLowQuota && pct <= danger) {
          const lastAt = lastLowNotifyAt.get(b.bucketId) || 0;
          if (now - lastAt >= LOW_QUOTA_COOLDOWN_MS) {
            lastLowNotifyAt.set(b.bucketId, now);
            const label = localizeBucket(b, lang);
            if (lang === 'zh-CN') {
              sendWindowsNotification(
                'Quota HUD · 低额度预警',
                `${label} 仅剩 ${pct.toFixed(1)}%（已低于 ${danger}% 阈值）`,
                'Warning'
              );
            } else {
              sendWindowsNotification(
                'Quota HUD · Low Quota Alert',
                `${label} is down to ${pct.toFixed(1)}% (below ${danger}% threshold)`,
                'Warning'
              );
            }
          }
        }

        if (settings?.notifyReset && typeof prevPct === 'number' && prevPct < 95 && pct >= 99) {
          lastLowNotifyAt.delete(b.bucketId);
          const label = localizeBucket(b, lang);
          if (lang === 'zh-CN') {
            sendWindowsNotification(
              'Quota HUD · 额度已重置',
              `${label} 已恢复满额（${pct.toFixed(1)}%）`,
              'Info'
            );
          } else {
            sendWindowsNotification(
              'Quota HUD · Quota Reset',
              `${label} has refreshed (${pct.toFixed(1)}%)`,
              'Info'
            );
          }
        }
      }
    }
  }

  return { evaluate };
}
