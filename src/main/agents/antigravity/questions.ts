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
  multiSelect: boolean
  options: ParsedOption[]
}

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
    if (optionsOf(property).length && isPlainString(properties[otherKey])) {
      companionFor.set(key, otherKey)
      companionKeys.add(otherKey)
    }
  }

  const primaryEntries = entries.filter(([key]) => !companionKeys.has(key))
  if (!primaryEntries.length) return

  const fields: ParsedField[] = []
  const questions: Question[] = primaryEntries.map(([key, property]) => {
    const multiSelect = property.type === 'array'
    const options = optionsOf(property)
    const otherKey = companionFor.get(key)
    const otherProperty = otherKey ? properties[otherKey] : undefined
    fields.push({ key, otherKey, multiSelect, options })
    return {
      id: key,
      question: property.title || property.description || (primaryEntries.length === 1 && params.message) || key,
      options: options.map(({ label, description }) => ({ label, description })),
      multiSelect,
      allowOther: options.length === 0 ? true : Boolean(otherKey),
      secret: isSecret(property) || isSecret(otherProperty)
    }
  })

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
      const content: Record<string, string | string[]> = {}
      fields.forEach((field, index) => {
        const answer = given[index]
        if (!answer || answer.skipped) return
        const values = answer.selected.map(
          (label) => field.options.find((option) => option.label === label)?.value ?? label
        )
        const other = answer.other.trim()
        if (!field.options.length) {
          if (other) content[field.key] = other
        } else if (field.multiSelect) {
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
