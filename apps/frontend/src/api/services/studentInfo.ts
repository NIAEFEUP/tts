import { backendUrl } from '../client'

// Vite will automatically grab ALL .jpg and .png files inside the mock_avatars folder
const avatarsMap = import.meta.glob('../../images/mock_avatars/*.{jpg,jpeg,png}', { eager: true, import: 'default' })
const mockAvatars = Object.values(avatarsMap) as string[]

const getStudentPictureUrl = (username?: string) => {
  // Session still loading — the avatar fallback covers it.
  if (!username) return ''

  if (!import.meta.env.PROD) {
    if (username.endsWith('999') && mockAvatars.length > 0) {
      // Deterministic pseudo-random index so the same user always gets the same avatar
      const index = parseInt(username.slice(0, -3) || '0', 10) % mockAvatars.length
      return mockAvatars[index]
    }
    return ''
  }

  // Production only (dev returns above): a plain string for `<img src>` — Eden
  // can't help here. The prod `/api` mount keeps it same-origin, so the session
  // cookie reaches the route.
  return `${backendUrl}/v1/students/${encodeURIComponent(username)}/photo`
}

const studentInfoService = {
  getStudentPictureUrl,
}

export default studentInfoService
