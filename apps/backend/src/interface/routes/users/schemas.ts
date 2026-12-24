import { t } from 'elysia'

export const professorSchema = t.Object({
  id: t.Number(),
  acronym: t.Union([t.String(), t.Null()]),
  name: t.Union([t.String(), t.Null()]),
})

export const slotSchema = t.Object({
  id: t.Number(),
  lessonType: t.String(),
  dayOfWeek: t.Number(),
  startMinute: t.Number(),
  durationMin: t.Number(),
  location: t.Union([t.String(), t.Null()]),
  professors: t.Array(professorSchema),
})

export const slotClassReferenceSchema = t.Object({
  id: t.Number(),
  name: t.String(),
})

export const slotDetailsSchema = t.Composite([slotSchema, t.Object({ classes: t.Array(slotClassReferenceSchema) })])

export const occurrenceSchema = t.Object({
  id: t.Number(),
  year: t.Number(),
  // 1 = first semester, 2 = second — a per-occurrence fact.
  semester: t.Union([t.Literal(1), t.Literal(2)]),
  // Sigarra occurrence page; the planner links the course unit name to it.
  url: t.String(),
  courseUnit: t.Object({
    id: t.Number(),
    acronym: t.String(),
    name: t.String(),
  }),
})

export const scheduleEntrySchema = t.Object({
  classId: t.Number(),
  className: t.String(),
  occurrence: occurrenceSchema,
  slots: t.Array(slotSchema),
})

export const classWithSlotsSchema = t.Object({
  id: t.Number(),
  name: t.String(),
  vacancies: t.Union([t.Number(), t.Null()]),
  filteredTeachers: t.Array(t.Number()),
  slots: t.Array(slotSchema),
})

export const enrolledStudentSchema = t.Object({
  id: t.String(),
  name: t.String(),
})

/** A roster entry: the enrolled student plus the class they are in. */
export const occurrenceStudentSchema = t.Object({
  id: t.String(),
  name: t.String(),
  classId: t.Number(),
  className: t.String(),
})
