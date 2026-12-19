import { WorkbenchChart } from '@soundworkbench/workbench-kit';
import React from 'react';
import { Button, Card, CardBody } from '../ui/timesheetControls';
import type { IpdTimesheetSummaryResponse } from '../../shared/ipd-ops/index';

export interface TimesheetSummaryStripProps {
  period: 'week' | 'month';
  summary: IpdTimesheetSummaryResponse | 'loading' | 'error';
  onRetry: () => void;
}

export function TimesheetSummaryStrip({ period, summary, onRetry }: TimesheetSummaryStripProps) {
  const [expanded, setExpanded] = React.useState(false);
  const totals = typeof summary === 'object' ? summary : null;
  const metrics = [
    [period === 'week' ? '本周总计工时' : '本月总计工时', totals?.totalHours, 'h'],
    ['实际研发工时', totals?.workHours, 'h'],
    ['出差在途时长', totals?.transitHours, 'h'],
    ['驻场补贴申报人天', totals?.onsiteEligibleDays, '天'],
  ] as const;
  return (
    <div style={{ display: 'grid', gap: 16, fontVariantNumeric: 'tabular-nums' }}>
      {summary === 'error' && (
        <div role="status" style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <span>{period === 'week' ? '本周' : '本月'}暂无汇总</span>
          <Button variant="secondary" size="sm" onClick={onRetry}>重试</Button>
        </div>
      )}
      {summary === 'loading' && <span role="status" className="cs-muted">正在加载工时汇总…</span>}
      <div className="rd-timesheet-grid">
        {metrics.map(([label, value, unit]) => (
          <Card key={label} title={label}>
            <CardBody>
              <div className="rd-timesheet-value">{value ?? '—'} <span className="cs-muted">{unit}</span></div>
            </CardBody>
          </Card>
        ))}
      </div>
      {totals && totals.byProject.length > 1 && (
        <details className="rd-project-chart" onToggle={event => setExpanded(event.currentTarget.open)}>
          <summary>查看项目工时分布</summary>
          {expanded && <WorkbenchChart label="各项目总工时" options={{
            data: totals.byProject,
            series: [{ type: 'bar', xKey: 'projectName', yKey: 'totalHours', yName: '工时（小时）' }],
          }} />}
        </details>
      )}
      {totals && totals.byProject.length > 0 && (
        <div data-timesheet-project-strip="true" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 12 }}>
          <span className="cs-muted">项目归集（{totals.startDate} 至 {totals.endDate}）</span>
          {totals.byProject.map((project) => (
            <span key={project.projectId}>
              {project.projectName} <strong>{project.totalHours} h</strong>
              {project.allowanceEligibleDays > 0 && <> · 补贴 {project.allowanceEligibleDays} 天</>}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
