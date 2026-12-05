import { useState, useEffect, memo, useCallback, useMemo, useRef } from 'react'
import './ui.css'

interface TreeNode {
  key: string
  title: React.ReactNode
  icon?: React.ReactNode
  children?: TreeNode[]
  isLeaf?: boolean
  disabled?: boolean
}

interface TreeProps {
  treeData: TreeNode[]
  selectedKeys?: string[]
  expandedKeys?: string[]
  defaultExpandedKeys?: string[]
  onSelect?: (keys: string[], info: { node: TreeNode }) => void
  onDoubleClick?: (node: TreeNode) => void
  onExpand?: (keys: string[]) => void
  onContextMenu?: (e: React.MouseEvent, node: TreeNode) => void
  className?: string
  style?: React.CSSProperties
}

const TREE_COLLAPSE_MS = 220
const TREE_STAGGER_LIMIT = 24

interface TreeNodeItemProps {
  node: TreeNode
  level: number
  index?: number
  isExpanded: boolean
  isSelected: boolean
  onToggle: (key: string) => void
  onSelect: (node: TreeNode) => void
  onDoubleClick?: (node: TreeNode) => void
  onContextMenu?: (e: React.MouseEvent, node: TreeNode) => void
  // 仅父节点透传集合，叶子节点传 undefined 以保持 React.memo 命中
  expandedSet?: Set<string>
  selectedSet?: Set<string>
}

const TreeNodeItem = memo(function TreeNodeItem({
  node,
  level,
  index = 0,
  isExpanded,
  isSelected,
  onToggle,
  onSelect,
  onDoubleClick,
  onContextMenu,
  expandedSet,
  selectedSet,
}: TreeNodeItemProps) {
  const hasChildren = Boolean(node.children && node.children.length > 0)
  const [childrenMounted, setChildrenMounted] = useState(isExpanded)
  const [closing, setClosing] = useState(false)

  useEffect(() => {
    if (isExpanded) {
      setChildrenMounted(true)
      setClosing(false)
      return
    }
    if (!childrenMounted) return
    setClosing(true)
    const timer = window.setTimeout(() => {
      setChildrenMounted(false)
      setClosing(false)
    }, TREE_COLLAPSE_MS)
    return () => window.clearTimeout(timer)
  }, [isExpanded])

  const handleClick = useCallback(() => {
    if (node.disabled) return
    onSelect(node)
  }, [node, onSelect])

  const handleDblClick = useCallback(() => {
    if (node.disabled) return
    window.getSelection()?.removeAllRanges()
    if (hasChildren) onToggle(node.key)
    onDoubleClick?.(node)
  }, [node, hasChildren, onToggle, onDoubleClick])

  const handleArrowClick = useCallback((e: React.MouseEvent) => {
    e.stopPropagation()
    if (node.disabled) return
    onToggle(node.key)
  }, [node, onToggle])

  const handleContextMenu = useCallback((e: React.MouseEvent) => {
    e.preventDefault()
    e.stopPropagation()
    onContextMenu?.(e, node)
  }, [node, onContextMenu])

  return (
    <div
      className="ui-tree-node"
      style={index < TREE_STAGGER_LIMIT ? { '--i': index } as React.CSSProperties : { animation: 'none' }}
    >
      <div
        className={`ui-tree-node-content ${isSelected ? 'selected' : ''} ${node.disabled ? 'disabled' : ''}`}
        style={{ paddingLeft: level * 16 + 8, userSelect: 'none' }}
        onClick={handleClick}
        onDoubleClick={handleDblClick}
        onContextMenu={handleContextMenu}
      >
        {hasChildren ? (
          <span className={`ui-tree-switcher ${isExpanded ? 'expanded' : ''}`} onClick={handleArrowClick}>▶</span>
        ) : (
          <span className="ui-tree-switcher-leaf" />
        )}
        {node.icon && <span className="ui-tree-icon">{node.icon}</span>}
        <span className="ui-tree-title">{node.title}</span>
      </div>
      {hasChildren && (isExpanded || childrenMounted) && (
        <div className={`ui-tree-children ${closing && !isExpanded ? 'closing' : ''}`}>
          <div className="ui-tree-children-inner">
          {node.children!.map((child, childIndex) => {
            const childHasChildren = Boolean(child.children && child.children.length > 0)
            return (
              <TreeNodeItem
                key={child.key}
                node={child}
                level={level + 1}
                index={childIndex}
                isExpanded={expandedSet?.has(child.key) ?? false}
                isSelected={selectedSet?.has(child.key) ?? false}
                onToggle={onToggle}
                onSelect={onSelect}
                onDoubleClick={onDoubleClick}
                onContextMenu={onContextMenu}
                expandedSet={childHasChildren ? expandedSet : undefined}
                selectedSet={childHasChildren ? selectedSet : undefined}
              />
            )
          })}
          </div>
        </div>
      )}
    </div>
  )
})

export function Tree({
  treeData,
  selectedKeys = [],
  expandedKeys: controlledExpandedKeys,
  defaultExpandedKeys = [],
  onSelect,
  onDoubleClick,
  onExpand,
  onContextMenu,
  className = '',
  style,
}: TreeProps) {
  const [innerExpandedKeys, setInnerExpandedKeys] = useState<string[]>(defaultExpandedKeys)
  const expandedKeys = controlledExpandedKeys ?? innerExpandedKeys

  const expandedSet = useMemo(() => new Set(expandedKeys), [expandedKeys])
  const selectedSet = useMemo(() => new Set(selectedKeys), [selectedKeys])

  const expandedKeysRef = useRef(expandedKeys)
  expandedKeysRef.current = expandedKeys
  const onExpandRef = useRef(onExpand)
  onExpandRef.current = onExpand
  const onSelectRef = useRef(onSelect)
  onSelectRef.current = onSelect
  const onDoubleClickRef = useRef(onDoubleClick)
  onDoubleClickRef.current = onDoubleClick
  const onContextMenuRef = useRef(onContextMenu)
  onContextMenuRef.current = onContextMenu

  const toggleExpand = useCallback((key: string) => {
    const current = expandedKeysRef.current
    const newKeys = current.includes(key)
      ? current.filter((k) => k !== key)
      : [...current, key]
    setInnerExpandedKeys(newKeys)
    onExpandRef.current?.(newKeys)
  }, [])

  const handleSelect = useCallback((node: TreeNode) => {
    onSelectRef.current?.([node.key], { node })
  }, [])

  const handleDoubleClick = useCallback((node: TreeNode) => {
    onDoubleClickRef.current?.(node)
  }, [])

  const handleContextMenu = useCallback((e: React.MouseEvent, node: TreeNode) => {
    onContextMenuRef.current?.(e, node)
  }, [])

  return (
    <div className={`ui-tree ${className}`} style={style}>
      {treeData.map((node) => {
        const hasChildren = Boolean(node.children && node.children.length > 0)
        return (
          <TreeNodeItem
            key={node.key}
            node={node}
            level={0}
            isExpanded={expandedSet.has(node.key)}
            isSelected={selectedSet.has(node.key)}
            onToggle={toggleExpand}
            onSelect={handleSelect}
            onDoubleClick={onDoubleClick ? handleDoubleClick : undefined}
            onContextMenu={onContextMenu ? handleContextMenu : undefined}
            expandedSet={hasChildren ? expandedSet : undefined}
            selectedSet={hasChildren ? selectedSet : undefined}
          />
        )
      })}
    </div>
  )
}
