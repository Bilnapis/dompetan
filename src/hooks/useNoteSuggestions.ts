import { useState, useEffect } from 'react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../contexts/AuthContext'

/**
 * Fetches a deduplicated list of all non-empty transaction notes
 * for the current user, to be used as autocomplete suggestions.
 */
export function useNoteSuggestions() {
  const { user } = useAuth()
  const [suggestions, setSuggestions] = useState<string[]>([])

  useEffect(() => {
    if (!user) return

    const fetchNotes = async () => {
      const { data, error } = await supabase
        .from('transactions')
        .select('note')
        .eq('user_id', user.id)
        .not('note', 'is', null)
        .neq('note', '')
        .order('created_at', { ascending: false })

      if (error || !data) return

      // Deduplicate and keep insertion order (most recent first)
      const seen = new Set<string>()
      const unique: string[] = []
      for (const row of data) {
        const n = (row.note as string).trim()
        if (n && !seen.has(n.toLowerCase())) {
          seen.add(n.toLowerCase())
          unique.push(n)
        }
      }
      setSuggestions(unique)
    }

    fetchNotes()
  }, [user])

  return suggestions
}
