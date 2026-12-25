import { computed, inject, provide, type ComputedRef, type InjectionKey } from 'vue'

const macrosKey: InjectionKey<ComputedRef<Record<string, string> | undefined>> = Symbol('lesson macros')

/** Makes the lesson's TeX macros available to every formula on its board. */
export const provideLessonMacros = (macros: () => Record<string, string> | undefined) => provide(macrosKey, computed(macros))

/** The TeX macros of the lesson this object belongs to. */
export const useLessonMacros = () => inject(macrosKey, computed(() => undefined))
