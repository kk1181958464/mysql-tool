import { useEffect } from 'react'
import { useConnectionStore } from '../stores/connection.store'

export function useConnection() {
  const connections = useConnectionStore((s) => s.connections)
  const activeConnectionId = useConnectionStore((s) => s.activeConnectionId)
  const connectionStatuses = useConnectionStore((s) => s.connectionStatuses)
  const connect = useConnectionStore((s) => s.connect)
  const disconnect = useConnectionStore((s) => s.disconnect)
  const testConnection = useConnectionStore((s) => s.testConnection)
  const saveConnection = useConnectionStore((s) => s.saveConnection)
  const deleteConnection = useConnectionStore((s) => s.deleteConnection)
  const setActiveConnection = useConnectionStore((s) => s.setActiveConnection)
  const loadConnections = useConnectionStore((s) => s.loadConnections)

  useEffect(() => {
    loadConnections()
  }, [loadConnections])

  const activeConnection = connections.find((c) => c.id === activeConnectionId) ?? null
  const activeStatus = activeConnectionId
    ? connectionStatuses[activeConnectionId] ?? null
    : null

  return {
    connections,
    activeConnection,
    activeConnectionId,
    activeStatus,
    connectionStatuses,
    connect,
    disconnect,
    testConnection,
    saveConnection,
    deleteConnection,
    setActiveConnection,
    loadConnections,
  }
}
