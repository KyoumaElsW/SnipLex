import type { WindowRole } from '@shared/types'
import { MainView } from '@renderer/views/main/MainView'
import { FloatingView } from '@renderer/views/floating/FloatingView'
import { OverlayView } from '@renderer/views/overlay/OverlayView'

export interface AppProps {
  role?: WindowRole
  initialTab?: 'history' | 'lexicon' | 'settings'
}

function resolveRoleFromLocation(): WindowRole {
  const params = new URLSearchParams(window.location.search)
  const view = params.get('view')
  if (view === 'floating' || view === 'overlay' || view === 'main') {
    return view
  }
  return 'main'
}

function resolveTabFromLocation(): 'history' | 'lexicon' | 'settings' {
  const params = new URLSearchParams(window.location.search)
  const tab = params.get('tab')
  if (tab === 'history' || tab === 'lexicon' || tab === 'settings') {
    return tab
  }
  return 'history'
}

export function App({ role, initialTab }: AppProps) {
  const activeRole = role ?? resolveRoleFromLocation()

  if (activeRole === 'floating') {
    return <FloatingView />
  }
  if (activeRole === 'overlay') {
    return <OverlayView />
  }
  return <MainView initialTab={initialTab ?? resolveTabFromLocation()} />
}
