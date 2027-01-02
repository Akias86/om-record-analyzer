import { useEffect } from 'react'
import type { UserSolutionRecord } from './userSolutionFiles'

export const APP_NAME = 'OM Record Analyzer'
export const COMMUNITY_BOARD = 'Community leaderboard'
export const LLM_BOARD = 'LLM leaderboard'
export const VALIDATOR = 'Solution validator'
export const llmPages = {
  overview: 'Overview',
  recent: 'Recent uploads',
  weekly: 'Weekly challenge',
}

export function useLeaderboardTitle(board: string, page?: string) {
  useEffect(() => {
    document.title = [page, board, APP_NAME].filter(Boolean).join(' · ')
  }, [board, page])
}

export function localSolutionName({ solutionName, fileName }: UserSolutionRecord) {
  return solutionName || fileName || 'Untitled'
}

export function localReplayTitle(record: UserSolutionRecord) {
  return `${localSolutionName(record)} · ${record.fullScore}`
}
