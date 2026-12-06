'use client';

import { useEffect, useState } from 'react';
import { FiLock } from 'react-icons/fi';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { InlineNotice } from '@/components/ui/InlineNotice';
import { getPasscodeStatus, verifyAccessPasscode } from '@/services/http';
import {
  PASSCODE_REQUIRED_EVENT,
  getStoredPasscode,
  setStoredPasscode,
} from '@/services/passcodeSession';

export default function PasscodeGate() {
  const [locked, setLocked] = useState(false);
  const [passcode, setPasscode] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');

  useEffect(() => {
    let active = true;

    const checkStatus = async () => {
      const { data, error } = await getPasscodeStatus();
      if (!active || error || !data?.enabled) {
        return;
      }

      const cached = getStoredPasscode();
      if (!cached) {
        setLocked(true);
        return;
      }

      const verifyResult = await verifyAccessPasscode(cached);
      if (active && (!verifyResult?.data?.valid || verifyResult?.error)) {
        setLocked(true);
      }
    };

    const handlePasscodeRequired = () => {
      setErrorMessage('访问口令已失效或未通过校验，请重新输入。');
      setLocked(true);
    };

    void checkStatus();
    window.addEventListener(PASSCODE_REQUIRED_EVENT, handlePasscodeRequired);
    return () => {
      active = false;
      window.removeEventListener(PASSCODE_REQUIRED_EVENT, handlePasscodeRequired);
    };
  }, []);

  if (!locked) {
    return null;
  }

  const handleSubmit = async (event) => {
    event.preventDefault();
    const trimmed = passcode.trim();
    if (!trimmed) {
      setErrorMessage('请输入访问口令。');
      return;
    }

    setSubmitting(true);
    setErrorMessage('');
    try {
      const { data, error } = await verifyAccessPasscode(trimmed);
      if (error || !data?.valid) {
        setErrorMessage(error || '访问口令错误，请重试。');
        return;
      }
      setStoredPasscode(trimmed);
      setLocked(false);
      setPasscode('');
      window.location.reload();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="passcode-gate-title"
      className="fixed inset-0 z-[60] flex items-center justify-center bg-paper/95 p-4 backdrop-blur-sm"
    >
      <div className="w-full max-w-sm rounded-xl border border-rule bg-paper p-6 shadow-sm">
        <div className="mb-5 space-y-2">
          <div className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-rule bg-paper-muted text-ink">
            <FiLock className="h-4 w-4" aria-hidden="true" />
          </div>
          <h2 id="passcode-gate-title" className="font-display text-xl font-semibold text-ink">
            工作区口令验证
          </h2>
          <p className="text-xs leading-5 text-ink-muted">
            当前后端已启用单人口令门禁，输入口令即可解锁你的规划与日程数据。
          </p>
        </div>

        {errorMessage ? (
          <InlineNotice tone="error" className="mb-4 text-xs">
            {errorMessage}
          </InlineNotice>
        ) : null}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="workspacePasscodeInput">访问口令</Label>
            <Input
              id="workspacePasscodeInput"
              type="password"
              variant="boxed"
              autoFocus
              autoComplete="current-password"
              value={passcode}
              onChange={(event) => setPasscode(event.target.value)}
              placeholder="输入 AITASK_ACCESS_PASSCODE"
              disabled={submitting}
            />
          </div>

          <Button
            type="submit"
            variant="primary"
            disabled={submitting}
            className="w-full border-seal bg-seal text-paper hover:bg-seal/90"
          >
            {submitting ? '正在验证...' : '解锁工作区'}
          </Button>
        </form>
      </div>
    </div>
  );
}
