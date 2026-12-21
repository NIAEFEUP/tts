import { useEffect, useContext } from 'react'
import { useNavigate } from 'react-router-dom'
import { AdminMainContent } from '../components/admin/AdminMainContent'
import { AdminStatisticsView } from '../components/admin/AdminStatisticsView'
import { AdminSidebar } from '../components/admin/AdminSidebar'
import { AdminExchangeSettings } from '../components/admin/AdminExchangeSettings'
import { AdminUsersView } from '../components/admin/users/AdminUsersView'
import { AdminActivityView } from '../components/admin/activity/AdminActivityView'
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
  const requiresSuperuser = page === 'users' || page === 'activity'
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
      <main className="min-w-0 flex-1 p-4 md:m-8 md:p-0">
        {page === 'pedidos' && <AdminMainContent />}
        {page === 'settings' && <AdminExchangeSettings />}
        {page === 'statistics' && <AdminStatisticsView />}
        {page === 'users' && <AdminUsersView />}
        {page === 'activity' && <AdminActivityView />}
      </main>
    </SidebarProvider>
  )
}

export default AdminPage
