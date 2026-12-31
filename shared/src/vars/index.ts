export const MAX_FILE_SIZE = 10 * 1024 * 1024;

export const STAR_BUDGET = 40;

export const userTypeValues = ["participant", "reviewer", "fraud", "admin"] as const

export const projectCategoryValues = ["CAD", "Game Development", "Web Development", "PCB Design", "App Development", "Desktop App Development"] as const

export const shipStatusValues = ["pre-initial", "voting", "pre-fraud", "failed", "pre-payout", "pre-t2", "finished", "changes-requested"] as const

export const timeEntryTypeValues = ["software-devlog", "hardware-devlog", "manual", "htlink"] as const

export const devlogTypeValues = ["hardware", "software"] as const

export const reviewDecisionValues = ["approve", "request-changes", "reject"] as const
export const reviewStageValues = ["t1", "t2"] as const
