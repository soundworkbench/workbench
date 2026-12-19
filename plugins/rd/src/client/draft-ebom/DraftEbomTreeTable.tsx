import { Badge, Button, Input, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@soundworkbench/workbench-kit/patterns';
import React, { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Check, Pencil, Plus, Trash2, X } from 'lucide-react';
import {
  DRAFT_BOM_STATUS_LABELS, parseAndNormalizeRefDes, type DraftBomStatus, type DraftBomTreeNode,
} from '../../shared/draft-ebom/index';
import { EbomLevel, EbomTreeTools, selectTreeRows } from '../ui/EbomTree';

export interface DraftEbomTreeTableProps {
  nodes: DraftBomTreeNode[];
  version: string;
  status: DraftBomStatus;
  isFrozen: boolean;
  busy: boolean;
  editingRowId: number | null;
  editQty: string;
  editRefDes: string;
  onStartEdit: (node: DraftBomTreeNode) => void;
  onChangeEditQty: (value: string) => void;
  onChangeEditRefDes: (value: string) => void;
  onCommitEdit: (node: DraftBomTreeNode) => void;
  onCancelEdit: () => void;
  onAddChild: (parentRowId: number) => void;
  onMoveSibling: (node: DraftBomTreeNode, direction: -1 | 1) => void;
  onDeleteRow: (node: DraftBomTreeNode) => void;
}

export function DraftEbomTreeTable({
  nodes,
  version,
  status,
  isFrozen,
  busy,
  editingRowId,
  editQty,
  editRefDes,
  onStartEdit,
  onChangeEditQty,
  onChangeEditRefDes,
  onCommitEdit,
  onCancelEdit,
  onAddChild,
  onMoveSibling,
  onDeleteRow,
}: DraftEbomTreeTableProps) {
  const editPreviewRef = useMemo(() => {
    if (editingRowId === null) return null;
    const q = Number(editQty);
    return parseAndNormalizeRefDes(editRefDes, Number.isFinite(q) ? q : undefined);
  }, [editingRowId, editQty, editRefDes]);

  const [query, setQuery] = useState('');
  const [collapsed, setCollapsed] = useState(new Set<number>());
  const [selected, setSelected] = useState<number | null>(null);
  const flat = useMemo(() => {
    const pending = [...nodes].reverse();
    const result: DraftBomTreeNode[] = [];
    while (pending.length) {
      const node = pending.pop()!;
      result.push(node);
      for (let i = node.children.length - 1; i >= 0; i--) pending.push(node.children[i]!);
    }
    return result;
  }, [nodes]);
  const term = query.trim().toLowerCase();
  const branches = flat.filter(n => n.children.length);
  const canToggle = !term && branches.length > 0;
  const visible = selectTreeRows(flat, n => n.depth, n => collapsed.has(n.id), term
    ? n => [n.sapCode, n.tempPartCode, n.partName, n.spec].some(field => field?.toLowerCase().includes(term))
    : undefined);

  function toggle(id: number) {
    setCollapsed(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  return <>
    <EbomTreeTools draft query={query} onChange={setQuery} levels={new Set(flat.map(n => n.depth)).size}
      onExpand={canToggle ? () => setCollapsed(new Set()) : undefined}
      onCollapse={canToggle ? () => setCollapsed(new Set(branches.map(n => n.id))) : undefined} />
    <Table className="rd-ebom" aria-label="草稿 EBOM 树表">
      <TableHeader>
        <TableRow>
          {['层级 / 序号', 'SAP 料号 / 临时编码', '物料名称', '类别与规格', '单机用量', '单位', '版本', '受控状态', '电路位号 (RefDes)', '操作']
            .map(label => <TableHead key={label}>{label}</TableHead>)}
        </TableRow>
      </TableHeader>
      <TableBody>
        {!visible.length && <TableRow><TableCell colSpan={10}>
          {term ? '当前筛选条件下无匹配 EBOM 物料' : '当前草稿 BOM 尚无明细行，可点击上方「新增物料行」或「导入 CAD/ECAD CSV 落库」'}
        </TableCell></TableRow>}
        {visible.map(({ entry: node, match }) => {
          const isEditing = editingRowId === node.id;
          return (
            <TableRow key={node.id} data-draft-row-id={node.id} data-selected={selected === node.id}
              data-plm-bom-match={match} onClick={() => setSelected(node.id)}>
              <TableCell>
                <EbomLevel depth={node.depth} label={node.itemNo} collapsed={collapsed.has(node.id)}
                  onToggle={!term && node.children.length ? () => toggle(node.id) : undefined} />
              </TableCell>
              <TableCell style={{ fontFamily: 'var(--font-mono, ui-monospace, monospace)', fontSize: 12 }}>
                {node.sapCode || <Badge variant="outline" data-unregistered-sap="true" title="尚未建立正式 SAP 料号">
                  {node.tempPartCode || '未建 SAP 料号'}
                </Badge>}
              </TableCell>
              <TableCell>
                <Button size="sm" variant="link" className="rd-ebom-name" aria-pressed={selected === node.id}>
                  {node.partName}
                </Button>
              </TableCell>
              <TableCell>{node.category}<div style={{ fontSize: 12, color: 'var(--muted-foreground)' }}>{node.spec}</div></TableCell>
              <TableCell>
                {isEditing ? <Input aria-label="编辑用量" type="number" step="any" value={editQty}
                  onChange={e => onChangeEditQty(e.target.value)} style={{ width: 80 }} /> : node.qty}
              </TableCell>
              <TableCell>{node.unit}</TableCell>
              <TableCell>{version}</TableCell>
              <TableCell><Badge>{DRAFT_BOM_STATUS_LABELS[status]}</Badge></TableCell>
              <TableCell>
                {isEditing ? <>
                  <Input aria-label="编辑电路位号" value={editRefDes} onChange={e => onChangeEditRefDes(e.target.value)}
                    placeholder="R1,R2,C10-C15" style={{ width: 176, fontFamily: 'var(--font-mono, ui-monospace, monospace)' }} />
                  {editPreviewRef?.warning && <span style={{ fontSize: 12, color: 'var(--destructive)' }}>{editPreviewRef.warning}</span>}
                </> : <>
                  <span style={{ fontFamily: 'var(--font-mono, ui-monospace, monospace)', fontSize: 12 }}>{node.refDes || '—'}</span>
                  {node.refDesWarning && <div data-refdes-warning="true" style={{ fontSize: 12, color: 'var(--destructive)' }}>
                    {node.refDesWarning}
                  </div>}
                </>}
              </TableCell>
              <TableCell>
                <div style={{ display: 'inline-flex' }}>
                  {isEditing ? (
                    <>
                      <Button size="icon-sm" variant="ghost"
                        aria-label="保存行内编辑"
                        data-action="save-inline-row"
                        onClick={() => onCommitEdit(node)}
                        disabled={busy || isFrozen}
                      >
                        <Check size={13} />
                      </Button>
                      <Button size="icon-sm" variant="ghost"
                        aria-label="取消行内编辑"
                        onClick={onCancelEdit}
                      >
                        <X size={13} />
                      </Button>
                    </>
                  ) : (
                    <>
                      <Button size="icon-sm" variant="ghost"
                        aria-label="行内编辑用量与位号"
                        data-action="edit-inline-row"
                        disabled={isFrozen || busy}
                        onClick={() => onStartEdit(node)}
                      >
                        <Pencil size={12} />
                      </Button>
                      <Button size="icon-sm" variant="ghost"
                        aria-label="新增子级物料"
                        disabled={isFrozen || busy}
                        onClick={() => onAddChild(node.id)}
                      >
                        <Plus size={12} />
                      </Button>
                      <Button size="icon-sm" variant="ghost"
                        aria-label="上移"
                        disabled={isFrozen || busy}
                        onClick={() => onMoveSibling(node, -1)}
                      >
                        <ArrowUp size={12} />
                      </Button>
                      <Button size="icon-sm" variant="ghost"
                        aria-label="下移"
                        disabled={isFrozen || busy}
                        onClick={() => onMoveSibling(node, 1)}
                      >
                        <ArrowDown size={12} />
                      </Button>
                      <Button size="icon-sm" variant="ghost"
                        aria-label="删除行"
                        disabled={isFrozen || busy}
                        onClick={() => onDeleteRow(node)}
                      >
                        <Trash2 size={12} />
                      </Button>
                    </>
                  )}
                </div>
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  </>;
}
