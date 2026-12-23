// The button that hands out the one mod by itself (game-mod/), for what maps need it for. (A mission's download has it in it.)
import { useState } from 'react'
import { downloadBlob } from './lib/exporter'
import { toastError } from './ui'

export function ModDownload() {
  const [done, setDone] = useState(false)
  const get = async () => {
    try {
      const { modZip } = await import('./lib/mission/mod')
      downloadBlob(await modZip(), 'SR1 Map Studio mod.zip')
      setDone(true)
    } catch (e) { toastError(e) }
  }
  return (
    <div className="col" style={{ gap: 4 }}>
      <button className="sm" style={{ alignSelf: 'flex-start' }} onClick={() => void get()}>Download the mod</button>
      <span className="faint small">{done
        ? 'Unpack it into SaintsReborn/dist/mods, then turn on SR1 Map Studio in the mod loader.'
        : 'Have an older copy? Let this one replace its files. Your missions stay.'}</span>
    </div>
  )
}
