import React, { useMemo, useState } from 'react'
import { Tabs } from '../../components/ui'
import {
  Zap,
  History,
  Activity,
  Lightbulb,
} from 'lucide-react'
import ExplainView from './ExplainView'
import QueryHistory from './QueryHistory'
import ServerMonitor from './ServerMonitor'
import IndexAdvisor from './IndexAdvisor'

interface Props {
  active?: boolean
}

const Performance: React.FC<Props> = ({ active = true }) => {
  const [activeKey, setActiveKey] = useState('explain')
  const items = useMemo(() => [
    { key: 'explain', label: <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}><Zap size={13.5} strokeWidth={1.75} /> EXPLAIN</span>, children: activeKey === 'explain' ? <ExplainView /> : null },
    { key: 'history', label: <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}><History size={13.5} strokeWidth={1.75} /> 查询历史</span>, children: activeKey === 'history' ? <QueryHistory active={active} /> : null },
    { key: 'monitor', label: <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}><Activity size={13.5} strokeWidth={1.75} /> 服务器监控</span>, children: activeKey === 'monitor' ? <ServerMonitor active={active} /> : null },
    { key: 'advisor', label: <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}><Lightbulb size={13.5} strokeWidth={1.75} /> 索引建议</span>, children: activeKey === 'advisor' ? <IndexAdvisor /> : null },
  ], [activeKey, active])

  return (
    <div style={{ padding: 16, height: '100%', overflow: 'auto' }}>
      <Tabs
        className="page-tabs"
        activeKey={activeKey}
        onChange={setActiveKey}
        items={items}
      />
    </div>
  )
}

export default Performance
