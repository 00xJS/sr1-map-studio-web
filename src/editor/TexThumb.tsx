// A small picture of a texture in the map.
import { useEffect, useState } from 'react'
import { useEditor } from './store'
import { textureUrl } from '../lib/assets'

export function TexThumb({ path }: { path: string }) {
  const project = useEditor((s) => s.project)
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => { setUrl(null); if (path) textureUrl(project, path).then(setUrl).catch(() => setUrl(null)) }, [path])
  return url ? <img className="tex-thumb" src={url} alt="" /> : <span className="tex-thumb" />
}
