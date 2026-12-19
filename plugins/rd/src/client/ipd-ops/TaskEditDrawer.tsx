import { useDictionary } from '../admin-config/runtime';
import { readTaskText, TaskTextFields } from './TaskTextFields';
import { formatProjectDisplayName } from '../ui/formatFileSize';
import { TaskRole } from './TaskRole';
import { assigneeFields, ResponsiblePersonPicker, type Person } from './ResponsiblePersonPicker';
import { RdSelect } from '../ui/RdSelect';
import { dismissOverlayFromButton } from '../ui/overlayStack';
import React, { useEffect, useMemo, useState } from 'react';
import { Lock } from 'lucide-react';
import {
  IPD_TASK_PRIORITIES,
  IPD_TASK_PRIORITY_LABELS,
  IPD_TASK_STATUSES,
  IPD_TASK_STATUS_LABELS,
  IPD_TASK_TYPES,
  IPD_TASK_TYPE_LABELS,
  type IpdTaskPriority,
  type IpdTaskRecord,
  type IpdTaskStatus,
  type IpdTaskType,
  type IpdTaskUpdateInput,
} from '../../shared/ipd-ops/index';
import { EntityCommentThread } from '../collab-ops/index';
import {
  DeleteRecordButton,
  INPUT_STYLE,
  IPD_OPS_TOKENS,
  NEUTRAL_BORDER,
  PRIMARY_BTN_STYLE,
  RightDrawer,
  SECONDARY_BTN_STYLE,
} from './sharedStyles';

export interface TaskEditDrawerProps {
  task: IpdTaskRecord | null;
  readOnly?: boolean;
  projectName?: string;
  allTasks: IpdTaskRecord[];
  submitting: boolean;
  errorMsg?: string | null;
  isVersionConflict?: boolean;
  onReload?: () => void;
  onDelete?: () => void;
  onClose: () => void;
  onSave: (taskId: number, input: IpdTaskUpdateInput) => Promise<void>;
}

function collectDescendantIds(allTasks: IpdTaskRecord[], rootId: number): Set<number> {
  const descendants = new Set<number>([rootId]);
  let added = true;
  while (added) {
    added = false;
    for (const item of allTasks) {
      if (
        item.parentTaskId !== null &&
        descendants.has(item.parentTaskId) &&
        !descendants.has(item.id)
      ) {
        descendants.add(item.id);
        added = true;
      }
    }
  }
  return descendants;
}

export function TaskEditDrawer({
  task,
  readOnly = false,
  projectName,
  allTasks,
  submitting,
  errorMsg,
  isVersionConflict = false,
  onReload,
  onClose, onDelete,
  onSave,
}: TaskEditDrawerProps) {
  const types = useDictionary('task_type');
  const [title, setTitle] = useState('');
  const [parentId, setParentId] = useState('');
  const [phase, setPhase] = useState('开发');
  const [taskType, setTaskType] = useState<IpdTaskType>('dev');
  const [priority, setPriority] = useState<IpdTaskPriority>('P1');
  const [status, setStatus] = useState<IpdTaskStatus>('todo');
  const [role, setRole] = useState('');
  const [assignee, setAssignee] = useState<Person | null>(null);
  const [plannedStart, setPlannedStart] = useState('');
  const [plannedEnd, setPlannedEnd] = useState('');

  useEffect(() => {
    if (!task) return;
    setTitle(task.title);
    setParentId(task.parentTaskId ? String(task.parentTaskId) : '');
    setPhase(task.phase);
    setTaskType(task.taskType);
    setPriority(task.priority);
    setStatus(task.status);
    setRole(task.ownerRole ?? '');
    setAssignee(null);
    setPlannedStart(task.plannedStart ?? '');
    setPlannedEnd(task.plannedEnd ?? '');
  }, [task]);

  // P2-11: Only allow same-project non-descendant tasks as parent options.
  const eligibleParents = useMemo(() => {
    if (!task) return [];
    const excluded = collectDescendantIds(allTasks, task.id);
    return allTasks.filter((t) => t.projectId === task.projectId && !excluded.has(t.id));
  }, [allTasks, task]);

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!task || readOnly) return;
    await onSave(task.id, {
      title: title.trim(),
      ...readTaskText(e.currentTarget, task),
      parentTaskId: parentId ? Number(parentId) : null,
      phase: phase.trim() || '开发',
      taskType,
      priority,
      status,
      ...(role !== task.ownerRole && { ownerRole: role }),
      ...(assignee && assigneeFields(assignee)),
      plannedStart: plannedStart || null,
      plannedEnd: plannedEnd || null,
      lockVersion: task.lockVersion,
    });
  };

  return (
    <RightDrawer
      open={Boolean(task)}
      title={task ? (readOnly ? `任务详情 ${task.taskCode}` : `编辑任务 ${task.taskCode}`) : '编辑任务'}
      subtitle={task ? `项目 ${formatProjectDisplayName(task.projectId, projectName)} · 乐观锁版本 v${task.lockVersion}` : undefined}
      drawerKey="task"
      onClose={onClose}
    >
      {task ? (
        <>
        {readOnly ? (
          <div
            data-task-readonly-hint="true"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 6,
              padding: '8px 10px',
              border: NEUTRAL_BORDER,
              borderRadius: 8,
              background: IPD_OPS_TOKENS.surfaceMuted,
              color: IPD_OPS_TOKENS.textSecondary,
              fontSize: 12,
              lineHeight: 1.5,
            }}
          >
            <Lock size={13} aria-hidden />
            <span>当前账号为只读权限，仅可查看任务详情。</span>
          </div>
        ) : null}
        {task.sourceSystem === 'meegle' ? (
          <div
            data-meegle-sync-hint="task"
            style={{
              padding: '8px 10px',
              marginBottom: 10,
              border: NEUTRAL_BORDER,
              borderRadius: 8,
              background: IPD_OPS_TOKENS.surfaceMuted,
              color: IPD_OPS_TOKENS.textSecondary,
              fontSize: 12,
              lineHeight: 1.5,
            }}
          >
            来自飞书项目同步：本地修改将在飞书增量同步时自动保留，不被覆盖。
          </div>
        ) : null}
        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {errorMsg ? (
            <div
              role="alert"
              data-drawer-error="task"
              style={{
                padding: '10px 12px',
                border: NEUTRAL_BORDER,
                borderRadius: 8,
                background: 'var(--cs-danger-bg)',
                color: IPD_OPS_TOKENS.danger,
                fontSize: 12.5,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
              }}
            >
              <span>{errorMsg}</span>
              {isVersionConflict && onReload ? (
                <button
                  type="button"
                  data-action="reload-latest-task"
                  onClick={onReload}
                  style={{ ...SECONDARY_BTN_STYLE, height: 28, fontSize: 12, flexShrink: 0 }}
                >
                  刷新最新
                </button>
              ) : null}
            </div>
          ) : null}

          <fieldset disabled={readOnly} style={{ border: 0, padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <span style={{ fontSize: 12, color: IPD_OPS_TOKENS.textSecondary }}>任务标题</span>
            <input
              type="text"
              aria-label="编辑任务标题"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              style={{ ...INPUT_STYLE, width: '100%' }}
              required
            />
          </label>

          <TaskTextFields key={task.id} task={task} />

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span style={{ fontSize: 12, color: IPD_OPS_TOKENS.textSecondary }}>任务状态</span>
              <RdSelect
                aria-label="编辑任务状态"
                disabled={readOnly || submitting}
                value={status}
                onValueChange={(nextValue) => setStatus(nextValue as IpdTaskStatus)}
                style={{ ...INPUT_STYLE, width: '100%' }}
                options={IPD_TASK_STATUSES.map((st) => ({ value: st, label: IPD_TASK_STATUS_LABELS[st] }))}
              />
            </label>

            <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span style={{ fontSize: 12, color: IPD_OPS_TOKENS.textSecondary }}>优先级</span>
              <RdSelect
                aria-label="编辑优先级"
                disabled={readOnly || submitting}
                value={priority}
                onValueChange={(nextValue) => setPriority(nextValue as IpdTaskPriority)}
                style={{ ...INPUT_STYLE, width: '100%' }}
                options={IPD_TASK_PRIORITIES.map((p) => ({ value: p, label: IPD_TASK_PRIORITY_LABELS[p] }))}
              />
            </label>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span style={{ fontSize: 12, color: IPD_OPS_TOKENS.textSecondary }}>任务类型</span>
              <RdSelect
                aria-label="编辑任务类型"
                disabled={readOnly || submitting}
                value={taskType}
                onValueChange={(nextValue) => setTaskType(nextValue as IpdTaskType)}
                style={{ ...INPUT_STYLE, width: '100%' }}
                options={types.choices(IPD_TASK_TYPES.map(value => ({ value, label: IPD_TASK_TYPE_LABELS[value] })), task?.taskType)}
              />
            </label>

            <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span style={{ fontSize: 12, color: IPD_OPS_TOKENS.textSecondary }}>所属阶段</span>
              <input
                type="text"
                aria-label="编辑所属阶段"
                value={phase}
                onChange={(e) => setPhase(e.target.value)}
                style={{ ...INPUT_STYLE, width: '100%' }}
              />
            </label>
          </div>

          <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <span style={{ fontSize: 12, color: IPD_OPS_TOKENS.textSecondary }}>
              上级父任务（仅限同项目且非子孙任务）
            </span>
            <RdSelect
              aria-label="编辑父任务"
              disabled={readOnly || submitting}
              value={parentId}
              onValueChange={(nextValue) => setParentId(nextValue)}
              style={{ ...INPUT_STYLE, width: '100%' }}
              options={[
                { value: '', label: '无（顶级 WBS 任务）' },
                ...eligibleParents.map((t) => ({ value: String(t.id), label: `${t.taskCode} · ${t.title}` })),
              ]}
            />
          </label>

          <TaskRole value={role} onChange={setRole} disabled={readOnly || submitting} />
          <div>
            <span style={{ fontSize: 12, color: IPD_OPS_TOKENS.textSecondary }}>执行人（责任人）</span>
            <ResponsiblePersonPicker label="任务责任人" disabled={readOnly || submitting} onChange={setAssignee}
              value={assignee ?? { name: task.assigneeName, userId: task.assigneeUserId, departmentName: task.assigneeDepartmentName }} />
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span style={{ fontSize: 12, color: IPD_OPS_TOKENS.textSecondary }}>计划开始</span>
              <input
                type="date"
                value={plannedStart}
                onChange={(e) => setPlannedStart(e.target.value)}
                style={{ ...INPUT_STYLE, width: '100%' }}
              />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span style={{ fontSize: 12, color: IPD_OPS_TOKENS.textSecondary }}>计划完成</span>
              <input
                type="date"
                value={plannedEnd}
                onChange={(e) => setPlannedEnd(e.target.value)}
                style={{ ...INPUT_STYLE, width: '100%' }}
              />
            </label>
          </div>
          </fieldset>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 8 }}>
            <button type="button" style={SECONDARY_BTN_STYLE} onClick={dismissOverlayFromButton}>
              {readOnly ? '关闭' : '取消'}
            </button>
            {!readOnly && onDelete && task.sourceSystem === 'native' && !task.externalWorkItemId &&
              <DeleteRecordButton key={task.id} kind="任务" title={task.title} busy={submitting} onDelete={onDelete} />}
            {!readOnly && (
              <button type="submit" disabled={submitting} style={PRIMARY_BTN_STYLE}>
                {submitting ? '保存中…' : '保存变更'}
              </button>
            )}
          </div>
        </form>
        <div style={{ marginTop: 12 }} data-drawer-comments="task">
          <EntityCommentThread
            entityType="task"
            entityId={String(task.id)}
            entityTitle={task.title}
            projectId={task.projectId}
          />
        </div>
        <div
          data-drawer-sync-meta="task"
          style={{
            marginTop: 12,
            padding: '8px 10px',
            borderTop: NEUTRAL_BORDER,
            fontSize: 11.5,
            color: IPD_OPS_TOKENS.textSecondary,
            display: 'flex',
            flexWrap: 'wrap',
            gap: '4px 12px',
          }}
        >
          <span>任务编号：{task.taskCode}</span>
          <span>同步来源：<span>{task.sourceSystem === 'meegle'
            ? (task.localEditedFields && task.localEditedFields.length > 0 ? '飞书同步 · 已编辑' : '飞书同步')
            : '本地创建'}</span></span>
        </div>
        </>
      ) : null}
    </RightDrawer>
  );
}
