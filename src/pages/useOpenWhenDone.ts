import { useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { toast } from '../ui'

/**
 * Opens what a page finished making. Something that takes a while may end after the player has gone to another page:
 * that page is left alone, and a toast offers it instead.
 */
export function useOpenWhenDone(): (to: string, name: string) => void {
  const nav = useNavigate()
  const here = useRef(false)
  useEffect(() => { here.current = true; return () => { here.current = false } }, [])
  return (to, name) => {
    if (here.current) nav(to)
    else toast(`“${name}” is ready.`, 'ok', 20_000, { label: 'Open', run: () => nav(to) })
  }
}
