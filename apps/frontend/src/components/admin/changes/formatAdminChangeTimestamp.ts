const changeTimestampFormatter = new Intl.DateTimeFormat('pt-PT', {
  dateStyle: 'medium',
  timeStyle: 'medium',
})

/** Formats an audit entry's ISO timestamp for display in pt-PT. */
export const formatAdminChangeTimestamp = (createdAt: string) => changeTimestampFormatter.format(new Date(createdAt))
