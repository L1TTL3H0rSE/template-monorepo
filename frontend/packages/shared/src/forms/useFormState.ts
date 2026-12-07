import { computed, reactive, ref, shallowRef, type ComputedRef } from "vue";

export type FieldErrors<T> = Partial<Record<keyof T, string>>;

export type FormState<T extends object> = {
  values: T;
  errors: FieldErrors<T>;
  submitting: ComputedRef<boolean>;
  isDirty: ComputedRef<boolean>;
  setErrors: (next: FieldErrors<T>) => void;
  reset: (next?: T) => void;
  submit: (handler: (values: T) => Promise<void>) => Promise<boolean>;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== "object") {
    return false;
  }
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function copyValue<T>(value: T): T {
  if (value === null || typeof value !== "object") {
    return value;
  }
  if (value instanceof Date) {
    return new Date(value.getTime()) as T;
  }
  if (typeof Blob !== "undefined" && value instanceof Blob) {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map(copyValue) as T;
  }
  if (!isRecord(value)) {
    throw new TypeError(
      "Форма принимает только обычные объекты, массивы, даты и файлы.",
    );
  }
  return Object.fromEntries(
    Object.entries(value).map(([key, field]) => [key, copyValue(field)]),
  ) as T;
}

function sameValue(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) {
    return true;
  }
  if (left instanceof Date && right instanceof Date) {
    return Object.is(left.getTime(), right.getTime());
  }
  if (Array.isArray(left) && Array.isArray(right)) {
    if (left.length !== right.length) {
      return false;
    }
    for (let index = 0; index < right.length; index += 1) {
      if (
        index in left !== index in right ||
        !sameValue(left[index], right[index])
      ) {
        return false;
      }
    }
    return true;
  }
  if (!isRecord(left) || !isRecord(right)) {
    return false;
  }

  const keys = Object.keys(left);
  return (
    keys.length === Object.keys(right).length &&
    keys.every(
      (key) => Object.hasOwn(right, key) && sameValue(left[key], right[key]),
    )
  );
}

/**
 * Минимальное состояние формы: значения, ошибки полей, флаг отправки.
 *
 * Обязанность, ради которой это не пишут в каждом компоненте заново:
 *
 *  - `submitting` блокирует повторную отправку, поэтому двойной клик не создаёт
 *    две сущности;
 *  - ошибки очищаются перед отправкой, поэтому предыдущая неудача не остаётся
 *    на экране после успеха;
 *  - `isDirty` даёт основание предупредить о несохранённых изменениях.
 *
 * Валидация сюда не входит намеренно: правила описываются схемой (zod) рядом с
 * контрактом домена, а не расползаются по компонентам.
 */
export function useFormState<T extends object>(initial: T): FormState<T> {
  const baseline = shallowRef(copyValue(initial));
  const values = reactive(copyValue(baseline.value)) as T;
  const errors = reactive({}) as FieldErrors<T>;
  const submittingFlag = ref(false);

  function setErrors(next: FieldErrors<T>): void {
    for (const key of Object.keys(errors)) {
      delete errors[key as keyof T];
    }
    Object.assign(errors, next);
  }

  function reset(next?: T): void {
    if (next !== undefined) {
      baseline.value = copyValue(next);
    }
    const target = copyValue(baseline.value);
    for (const key of Object.keys(values)) {
      if (!Object.hasOwn(target, key)) {
        Reflect.deleteProperty(values, key);
      }
    }
    Object.assign(values, target);
    setErrors({});
  }

  async function submit(
    handler: (values: T) => Promise<void>,
  ): Promise<boolean> {
    if (submittingFlag.value) {
      return false;
    }

    const previousBaseline = baseline.value;
    const submitted = copyValue(values);
    submittingFlag.value = true;
    setErrors({});

    // Ошибка НЕ перехватывается: её показывает вызывающий — только он знает,
    // какому полю её приписать и что сказать пользователю. Задача finally —
    // снять флаг отправки в обоих исходах, иначе неудача навсегда блокирует
    // кнопку.
    try {
      await handler(copyValue(submitted));
      if (baseline.value === previousBaseline) {
        baseline.value = submitted;
      }

      return true;
    } finally {
      submittingFlag.value = false;
    }
  }

  return {
    values,
    errors,
    submitting: computed(() => submittingFlag.value),
    isDirty: computed(() => !sameValue(values, baseline.value)),
    setErrors,
    reset,
    submit,
  };
}
