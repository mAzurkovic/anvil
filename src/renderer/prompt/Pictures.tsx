import { PICTURE_START_BYTES, pictureType } from '../../shared/files'
import { Icon } from '../ui/Icon'

const MAX_PICTURE_BYTES = 5_000_000
const MAX_PICTURES = 20

export interface Draft {
  pictures: string[]
  problems: string[]
}

export const emptyDraft: Draft = { pictures: [], problems: [] }

async function findProblem(file: File) {
  const start = await file.slice(0, PICTURE_START_BYTES).arrayBuffer().catch(() => new ArrayBuffer())
  if (!pictureType(new Uint8Array(start))) {
    return 'Anvil can add only PNG, JPEG, GIF and WebP pictures.'
  }
  return file.size > MAX_PICTURE_BYTES ? 'This picture is larger than 5 MB.' : null
}

export async function addPictures(files: File[]) {
  const found = await Promise.all(files.map(findProblem))
  const allowed = files.filter((_, index) => found[index] === null)
  const problems = [...new Set(found.filter((problem) => problem !== null))]
  const added = await Promise.all(
    allowed
      .slice(0, MAX_PICTURES)
      .map(async (file) => window.anvil.addPicture(new Uint8Array(await file.arrayBuffer())))
  )
  return ({ pictures }: Draft): Draft => {
    const room = Math.max(0, MAX_PICTURES - pictures.length)
    return {
      pictures: [...pictures, ...added.slice(0, room)],
      problems:
        allowed.length > room ? [...problems, 'A prompt can have 20 pictures at most.'] : problems
    }
  }
}

export function Pictures({ ids, onRemove }: { ids: string[]; onRemove?: (id: string) => void }) {
  return (
    <div className="pictures">
      {ids.map((id, index) => (
        <div key={id} className="picture">
          <img src={`anvil://picture/${id}`} alt={`Picture ${index + 1}`} />
          {onRemove && (
            <button
              type="button"
              className="remove-picture"
              aria-label={`Remove picture ${index + 1}`}
              title="Remove"
              onClick={() => onRemove(id)}
            >
              <Icon size={10} box={12}>
                <path d="M2.5 2.5l7 7M9.5 2.5l-7 7" />
              </Icon>
            </button>
          )}
        </div>
      ))}
    </div>
  )
}
