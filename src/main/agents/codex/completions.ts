import { dataFolder } from '../../environment'
import { completeFiles, createCommandCache, findCommands, type Command } from '../completions'
import { ask } from './connection'
import type { SkillsListReply } from './protocol'

async function fetchCommands(cwd: string): Promise<Command[]> {
  const reply = await ask((codex) => codex.request<SkillsListReply>('skills/list', { cwds: [cwd] }))
  const skills = reply.data.flatMap((entry) => entry.skills)
  return skills
    .filter((skill) => skill.enabled !== false)
    .map((skill) => ({
      name: skill.name,
      description: skill.interface?.shortDescription ?? skill.shortDescription ?? skill.description ?? ''
    }))
}

const cache = createCommandCache(fetchCommands)

export async function complete(folder: string | undefined, word: string): Promise<Completion[]> {
  if (word[0] === '@') return completeFiles(folder, word)
  if (word[0] !== '/' && word[0] !== '$') return []
  try {
    const commands = await cache.get(folder ?? dataFolder)
    return findCommands(commands, word.slice(1), '$')
  } catch (error) {
    console.error(error)
    return []
  }
}
