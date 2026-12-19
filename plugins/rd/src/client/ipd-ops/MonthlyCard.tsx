import React, { useEffect, useRef, useState } from 'react';
import type { APIClientLike } from '@nocobase/client';
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogTitle,
} from '@soundworkbench/workbench-kit';
import { StatusPill } from '@soundworkbench/workbench-kit/patterns';
import type { MonthlyAccounting, ReminderResult } from '../../shared/ipd-ops';
import { requestAction } from '../api/workbenchApi';
import { errorText } from '../api/feedback';
import { Button, Card, CardBody } from '../ui/timesheetControls';
import { useViewer } from '../viewer';

export function MonthlyCard({ client, revision }: { client: APIClientLike; revision: number }) {
  const viewer = useViewer();
  const [data, setData] = useState<MonthlyAccounting>();
  const [retry, setRetry] = useState(0);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const active = useRef(false);

  useEffect(() => {
    active.current = true;
    let current = true;
    setData(undefined);
    setConfirm(false);
    setMessage('');
    requestAction<MonthlyAccounting>({ client, action: 'ipdTimesheetMonthly', signal: viewer?.signal })
      .then(({ data }) => {
        if (!data?.month || !['all', 'self'].includes(data.scope)) throw new Error('月度汇总不可用');
        if (current) setData(data);
      }).catch(err => { if (current) setMessage(errorText(err, '月度汇总加载失败')); });
    return () => { current = active.current = false; };
  }, [client, viewer, revision, retry]);

  async function run(kind: 'export' | 'remind') {
    if (busy || !data) return;
    setBusy(true);
    setMessage('');
    try {
      if (kind === 'export') {
        const response = await client.request<string>({
          url: 'rdWorkbench:ipdTimesheetExport', method: 'get', params: { month: data.month },
          responseType: 'text', signal: viewer?.signal,
        });
        if (!active.current || viewer && !viewer.isCurrent()) return;
        if (typeof response.data !== 'string' || !response.data.trimStart().startsWith('"月份",')) {
          throw new Error('未收到有效的月度核算表');
        }
        const link = document.createElement('a');
        link.href = URL.createObjectURL(new Blob(['\uFEFF', response.data.trimStart()], { type: 'text/csv;charset=utf-8' }));
        link.download = '月度核算表-' + data.month + '.csv';
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 1000);
      } else {
        const { data: result } = await requestAction<ReminderResult>({
          client, action: 'ipdTimesheetRemind', method: 'POST', data: { dry_run: !data.live }, signal: viewer?.signal,
        });
        setMessage('已发送 ' + result.sent + ' 人，预演 ' + result.dryRun + ' 人，跳过 ' + result.skipped + ' 人。');
      }
    } catch (err) {
      setMessage(errorText(err, kind === 'export' ? '导出失败' : '提醒失败'));
    } finally {
      setConfirm(false);
      setBusy(false);
    }
  }

  return <Card title="月度汇总与财务/人事导出" actions={data &&
    <Button variant="secondary" disabled={busy} onClick={() => void run('export')}>导出月度核算表（CSV）</Button>}>
    <CardBody>
      {data && <div style={{ display: 'grid', gap: 12, fontVariantNumeric: 'tabular-nums' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 12 }}>
          <span>{data.month} · {data.scope === 'self' ? '仅可查看及导出本人数据' : '全员核算'}</span>
          <StatusPill tone={data.live ? 'ok' : 'quiet'}>{data.live ? '飞书受控外发' : '飞书仅预演'}</StatusPill>
        </div>
        <div className="rd-timesheet-grid">
          <div>当月填报覆盖率<br /><strong>{data.coverage == null ? '—' : data.coverage + '%'}</strong>
            <small>（{data.submitted}/{data.expected} 人）</small></div>
          <div>昨日未填报<br /><strong>{data.missingCount} 人</strong></div>
          <div>本月驻场补贴<br /><strong>{data.onsiteDays} 人天</strong></div>
          {data.canRemind && <Button disabled={busy || !data.missingCount}
            onClick={() => data.live ? setConfirm(true) : void run('remind')}>一键提醒{!data.live && '（预演）'}</Button>}
        </div>
        <small className="cs-muted">本月已填报人数占应填人数的比例。补贴每天每人计一次，归入当日驻场工时最长的项目。
          {data.canRemind && '提醒受飞书外发开关和接收人范围限制，同日去重。'}</small>
      </div>}
      {!data && !message && <span role="status">正在汇总…</span>}
      {message && <div role="status">{message} <Button variant="ghost" disabled={busy}
        onClick={() => setRetry(n => n + 1)}>刷新汇总</Button></div>}
      <AlertDialog open={confirm} onOpenChange={open => { if (!busy) setConfirm(open); }}>
        <AlertDialogContent>
          <AlertDialogTitle>确认发送工时提醒？</AlertDialogTitle>
          <AlertDialogDescription>将重新核对 {data?.yesterday} 未填报成员，仅向允许接收的成员发送飞书提醒。</AlertDialogDescription>
          <AlertDialogCancel disabled={busy}>取消</AlertDialogCancel>
          <Button loading={busy} onClick={() => void run('remind')}>确认发送</Button>
        </AlertDialogContent>
      </AlertDialog>
    </CardBody>
  </Card>;
}
