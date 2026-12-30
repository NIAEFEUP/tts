import { useEffect, useContext } from 'react'
import { useNavigate } from 'react-router-dom'
import { AdminMainContent } from '../components/admin/AdminMainContent'
import { AdminStatisticsView } from '../components/admin/AdminStatisticsView'
import { AdminSidebar } from '../components/admin/AdminSidebar'
import { AdminExchangeSettings } from '../components/admin/AdminExchangeSettings'
import { AdminActiveTermSettings } from '../components/admin/AdminActiveTermSettings'
import { AdminUsersView } from '../components/admin/users/AdminUsersView'
import { SidebarProvider } from '../components/ui/sidebar'
import SessionContext from '../contexts/SessionContext'
import api from '../api/backend'

type Props = {
  page: string
}

const AdminPage = ({ page }: Props) => {
  const navigate = useNavigate()
  const { signedIn, user, isSessionLoading } = useContext(SessionContext)

  const isAuthorized = signedIn && user?.is_admin
  const requiresSuperuser = page === 'users' || page === 'config'
  const isAllowed = isAuthorized && (!requiresSuperuser || user?.role === 'SUPERUSER')

  useEffect(() => {
    if (isSessionLoading) return

    if (!signedIn) {
      window.location.href = api.OIDC_LOGIN_URL
      return
    }

    if (!isAuthorized) {
      navigate('/exchange')
      return
    }

    if (requiresSuperuser && user?.role !== 'SUPERUSER') {
      navigate('/admin')
    }
  }, [isSessionLoading, isAuthorized, requiresSuperuser, signedIn, user?.role, navigate])

  if (isSessionLoading) {
    return <div>Loading...</div>
  }

  if (!isAllowed) {
    return null
  }

  return (
    <SidebarProvider>
      <AdminSidebar />
      <main className="min-w-0 flex-1 pt-[max(1rem,env(safe-area-inset-top,0px))] pb-[max(1rem,env(safe-area-inset-bottom,0px))] pl-[max(1rem,env(safe-area-inset-left,0px))] pr-[max(1rem,env(safe-area-inset-right,0px))] md:m-8 md:p-0">
        {page === 'pedidos' && <AdminMainContent />}
        {page === 'settings' && <AdminExchangeSettings />}
        {page === 'config' && <AdminActiveTermSettings />}
        {page === 'statistics' && <AdminStatisticsView />}
        {page === 'users' && <AdminUsersView />}
      </main>
    </SidebarProvider>
  )
}

export default AdminPage
