'use client';

import React, { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { checkForAppUpdate } from '@/services/appUpdateService';
import { getAppVersionInfo } from '@/services/nativeBridge';
import AppUpdateDetails from './AppUpdateDetails';

const PLATFORM_LABELS = { android: 'Android', ios: 'iOS', web: '网页' };

export default function AppAboutSection() {
  const [version, setVersion] = useState(null);
  const [result, setResult] = useState(null);
  const [checking, setChecking] = useState(false);

  useEffect(() => {
    let active = true;
    void getAppVersionInfo().then((info) => {
      if (active) setVersion(info);
    });
    return () => { active = false; };
  }, []);

  const check = async () => {
    setChecking(true);
    setResult(null);
    const nextResult = await checkForAppUpdate({ force: true });
    if (nextResult.current) setVersion(nextResult.current);
    setResult(nextResult);
    setChecking(false);
  };

  let feedback = '';
  if (result?.status === 'up-to-date') feedback = '已是最新版本。';
  if (result?.status === 'error') feedback = result.error;
  if (result?.status === 'available') {
    feedback = `${result.forceUpdate ? '需要更新至' : '发现新版本'} ${result.version}`;
  }

  return (
    <section aria-label="关于与更新" className="space-y-4 rounded-xl border border-rule bg-paper p-4">
      <dl className="space-y-2 text-sm">
        {[
          ['当前版本', version?.version],
          ['构建号', version?.versionCode],
          ['运行环境', PLATFORM_LABELS[version?.platform] ?? version?.platform],
        ].map(([label, value]) => (
          <div key={label} className="grid grid-cols-[auto_minmax(0,1fr)] gap-4">
            <dt className="text-ink-muted">{label}</dt>
            <dd className="break-words text-right font-medium text-ink">{value ?? '读取中…'}</dd>
          </div>
        ))}
      </dl>
      <div className="space-y-2 border-t border-rule pt-3">
        <Button type="button" variant="secondary" className="min-h-12" disabled={checking} onClick={check}>
          {checking ? '正在检查…' : '检查更新'}
        </Button>
        <p role="status" className={feedback ? 'break-words text-sm text-ink-body' : 'sr-only'}>{feedback}</p>
        {result?.status === 'available' ? <AppUpdateDetails remote={result.remote} /> : null}
      </div>
    </section>
  );
}
