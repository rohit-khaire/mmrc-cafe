import { useEffect, useState } from 'react';
import { currentSubscription, pushSupported, turnPushOff, turnPushOn } from '../push.ts';
import { Button } from '../ui/controls.tsx';
import { Notice } from '../ui/display.tsx';

export function PushSetting() {
  const [on, setOn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (pushSupported) void currentSubscription().then((found) => setOn(!!found && Notification.permission === 'granted'));
  }, []);
  const toggle = async () => {
    setBusy(true);
    setError('');
    try {
      await (on ? turnPushOff() : turnPushOn());
      setOn(!on);
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const blocked = pushSupported && Notification.permission === 'denied';
  return (
    <div className="mb-5 space-y-3 border-t border-line pt-5">
      <h3 className="font-bold">Notifications</h3>
      <p className="text-sm text-muted">
        {!pushSupported ? 'This browser cannot show notifications. On an iPhone, add MMRC Café to the Home Screen and open it from there.'
          : blocked ? 'Notifications are blocked. Allow them for this site in your browser settings.'
          : on ? 'On for this phone.' : 'Get alerts even when the app is closed.'}
      </p>
      {error && <Notice tone="due">{error}</Notice>}
      {pushSupported && !blocked && <Button kind="plain" onClick={toggle} busy={busy} wide>{on ? 'Turn off notifications' : 'Turn on notifications'}</Button>}
    </div>
  );
}
