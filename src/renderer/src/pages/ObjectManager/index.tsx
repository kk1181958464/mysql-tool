import React, { useState } from 'react'
import { Tabs } from '../../components/ui'
import { Eye, Code2, Zap, Clock, Search } from 'lucide-react'
import ViewManager from './ViewManager'
import ProcedureManager from './ProcedureManager'
import TriggerManager from './TriggerManager'
import EventManager from './EventManager'
import GlobalSearch from './GlobalSearch'

const ObjectManager: React.FC = () => {
  const [activeKey, setActiveKey] = useState('views')

  return (
    <div style={{ padding: 16, height: '100%', overflow: 'auto' }}>
      <Tabs
        activeKey={activeKey}
        onChange={setActiveKey}
        items={[
          { key: 'views', label: <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}><Eye size={13.5} strokeWidth={1.75} /> 视图</span>, children: activeKey === 'views' ? <ViewManager /> : null },
          { key: 'procedures', label: <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}><Code2 size={13.5} strokeWidth={1.75} /> 存储过程/函数</span>, children: activeKey === 'procedures' ? <ProcedureManager /> : null },
          { key: 'triggers', label: <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}><Zap size={13.5} strokeWidth={1.75} /> 触发器</span>, children: activeKey === 'triggers' ? <TriggerManager /> : null },
          { key: 'events', label: <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}><Clock size={13.5} strokeWidth={1.75} /> 事件</span>, children: activeKey === 'events' ? <EventManager /> : null },
          { key: 'search', label: <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}><Search size={13.5} strokeWidth={1.75} /> 全局搜索</span>, children: activeKey === 'search' ? <GlobalSearch /> : null },
        ]}
      />
    </div>
  )
}

export default ObjectManager
