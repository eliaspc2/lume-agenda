import { resolve } from 'node:path';

import { readJson, writeJson } from '../storage/json-store.js';

const EMPTY_COURSES = {
  schemaVersion: 1,
  courses: [],
};

export class CourseStore {
  constructor(paths) {
    this.paths = paths;
    this.coursesPath = resolve(paths.dataRoot, 'courses', 'courses.json');
  }

  async listCourses() {
    return (await this.readCourses()).courses;
  }

  async findCourse(courseId) {
    const normalized = normalizeCourseId(courseId);
    return (await this.listCourses()).find((course) => normalizeCourseId(course.courseId) === normalized);
  }

  async requireCourse(courseId) {
    const course = await this.findCourse(courseId);
    if (!course) {
      throw new Error(`Unknown course: ${courseId}`);
    }

    return course;
  }

  async upsertCourse(input) {
    const courses = await this.readCourses();
    const normalized = normalizeCourseId(input.courseId);
    const existing = courses.courses.find((course) => normalizeCourseId(course.courseId) === normalized);
    const next = {
      courseId: normalized,
      name: input.name?.trim() || normalized,
      enabled: input.enabled ?? true,
      defaultAlertPolicy: input.defaultAlertPolicy ?? existing?.defaultAlertPolicy ?? defaultPolicyForCourse(normalized),
    };

    if (existing) {
      Object.assign(existing, next);
    } else {
      courses.courses.push(next);
    }

    courses.courses.sort((left, right) => left.courseId.localeCompare(right.courseId));
    await writeJson(this.coursesPath, courses);
    return next;
  }

  async readCourses() {
    return readJson(this.coursesPath, EMPTY_COURSES);
  }
}

export function normalizeCourseId(courseId) {
  return String(courseId ?? '').trim().toUpperCase();
}

function defaultPolicyForCourse(courseId) {
  if (courseId === 'EFA') {
    return {
      kind: 'previous_day_time',
      time: '20:00',
      label: 'Dia anterior as 20:00',
    };
  }

  return {
    kind: 'same_day_time',
    time: '17:00',
    label: 'Proprio dia as 17:00',
  };
}
