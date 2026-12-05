// Equipe 3.0 · formas que o servidor entrega à tela (client-safe).

import type { GenerationKind, TeamTool } from './tools'
import type { ReviewStatus } from './reviews'

export type TeamRole = 'owner' | 'admin' | 'member'

export interface TeamMember {
  userId: string
  name: string
  email: string
  role: TeamRole
  joinedAt: string | null
  cap: number | null
}

export interface TeamGeneration {
  kind: GenerationKind
  id: string
  userId: string
  /** Imagem leve para a grade (preview quando existe; capa no vídeo). */
  thumbUrl: string | null
  isVideo: boolean
  tool: TeamTool
  title: string
  sub: string
  nodes: number
  createdAt: string
  reviewStatus: string | null
}

export interface TeamReview {
  id: string
  kind: GenerationKind
  generationId: string
  authorId: string
  requestedBy: string | null
  requestNote: string | null
  status: ReviewStatus
  reviewerId: string | null
  reviewNote: string | null
  createdAt: string
  decidedAt: string | null
}

export interface ReviewWithImage extends TeamReview {
  image: TeamGeneration | null
}

export interface TeamInvite {
  id: string
  email: string
  role: string
  expiresAt: string
}

/** Uma linha da lista de pessoas. Números do mês corrente. */
export interface PersonView extends TeamMember {
  isSelf: boolean
  monthImages: number
  monthNodes: number
  lastActivity: string | null
}
