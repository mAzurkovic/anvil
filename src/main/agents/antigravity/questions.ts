import { randomUUID } from 'node:crypto'
import type { ElicitationParams, SchemaOption, SchemaProperty } from './protocol'

interface ParsedOption {
  value: string
  label: string
  description: string
}

interface ParsedField {
  key: string
  otherKey?: string
  kind: 'boolean' | 'multi' | 'single' | 'text'
  options: ParsedOption[]
}

const booleanOptions: ParsedOption[] = [
  { value: 'true', label: 'Yes', description: '' },
  { value: 'false', label: 'No', description: '' }
]

function fromChoices(choices: SchemaOption[]): ParsedOption[] {
  return choices.map(({ const: value, title, description }) => ({
    value: String(value),
    label: title || String(value),
    description: description ?? ''
  }))
}

function extractOptions(source?: Pick<SchemaProperty, 'oneOf' | 'anyOf' | 'enum' | 'enumNames'>): ParsedOption[] {
  if (!source) return []
  if (source.oneOf?.length) return fromChoices(source.oneOf)
  if (source.anyOf?.length) return fromChoices(source.anyOf)
  if (source.enum?.length) {
    return source.enum.map((value, index) => ({
      value: String(value),
      label: source.enumNames?.[index] || String(value),
      description: ''
    }))
  }
  return []
}

function optionsOf(property: SchemaProperty) {
  return extractOptions(property.type === 'array' ? property.items : property)
}

function isPlainString(property?: SchemaProperty) {
  return Boolean(property && (!property.type || property.type === 'string') && !optionsOf(property).length)
}

function isSecret(property?: SchemaProperty) {
  return property?.format === 'password' || property?.writeOnly === true
}

export function createQuestionRequest(params?: ElicitationParams) {
  if (!params || params.mode === 'url') return
  const properties = params.requestedSchema?.properties
  if (!properties) return
  const entries = Object.entries(properties)
  if (!entries.length) return

  const companionFor = new Map<string, string>()
  const companionKeys = new Set<string>()
  for (const [key, property] of entries) {
    const otherKey = `${key}_other`
    if (
      (!property.type || property.type === 'string' || property.type === 'array') &&
      optionsOf(property).length &&
      isPlainString(properties[otherKey])
    ) {
      companionFor.set(key, otherKey)
      companionKeys.add(otherKey)
    }
  }

  const primaryEntries = entries.filter(([key]) => !companionKeys.has(key))
  if (!primaryEntries.length) return

  const fields: ParsedField[] = []
  const questions: Question[] = []
  for (const [key, property] of primaryEntries) {
    const { type } = property
    const isString = !type || type === 'string'
    const isBoolean = type === 'boolean'
    const isArray = type === 'array'
    if (!isString && !isBoolean && !isArray) return
    const options = isBoolean ? booleanOptions : optionsOf(property)
    if (isArray && !options.length) return
    const otherKey = isBoolean ? undefined : companionFor.get(key)
    const otherProperty = otherKey ? properties[otherKey] : undefined
    const kind = isBoolean ? 'boolean' : isArray ? 'multi' : options.length ? 'single' : 'text'
    fields.push({ key, otherKey, kind, options })
    questions.push({
      question: property.title || property.description || (primaryEntries.length === 1 && params.message) || key,
      options: options.map(({ label, description }) => ({ label, description })),
      multiSelect: isArray,
      allowOther: kind === 'text' ? true : Boolean(otherKey),
      secret: !isBoolean && (isSecret(property) || isSecret(otherProperty))
    })
  }

  return {
    item: {
      id: randomUUID(),
      kind: 'approval' as const,
      actionId: params.toolCallId ?? '',
      title: 'Antigravity asks a question',
      detail: '',
      questions,
      answer: null
    },
    buildResponse(given: QuestionAnswer[]) {
      if (fields.every((_, index) => !given[index] || given[index].skipped)) {
        return { action: 'decline' as const }
      }
      const content: Record<string, string | string[] | boolean> = {}
      fields.forEach((field, index) => {
        const answer = given[index]
        if (!answer || answer.skipped) return
        const values = answer.selected.map(
          (label) => field.options.find((option) => option.label === label)?.value ?? label
        )
        const other = answer.other.trim()
        if (field.kind === 'boolean') {
          if (values.length) content[field.key] = values[0] === 'true'
        } else if (field.kind === 'text') {
          if (other) content[field.key] = other
        } else if (field.kind === 'multi') {
          if (values.length) content[field.key] = values
          if (other && field.otherKey) content[field.otherKey] = other
        } else if (values.length) {
          content[field.key] = values[0]
        } else if (other && field.otherKey) {
          content[field.otherKey] = other
        }
      })
      return { action: 'accept' as const, content }
    },
    cancelled: { action: 'cancel' as const }
  }
}

export type QuestionDecision = NonNullable<ReturnType<typeof createQuestionRequest>>
