import { useEffect, useMemo, useRef, useState } from 'react'
import { Badge } from '@astryxdesign/core/Badge'
import { Button } from '@astryxdesign/core/Button'
import { Collapsible } from '@astryxdesign/core/Collapsible'
import { IconButton } from '@astryxdesign/core/IconButton'
import { Text } from '@astryxdesign/core/Text'
import { VStack } from '@astryxdesign/core/VStack'
import { Pencil, Trash2, X } from 'lucide-react'
import { OFFICIAL_CATEGORY_NAMES, formatCategoryChain, normalizeCategoryName, parseCategoryCached } from '../../lib/customCategories'
import type { CustomCategoryDef } from '../../lib/customCategories'
import type { CategorySaveResult } from '../../state/useCustomCategories'

interface CategoryManagerProps {
  position: { top: number; right: number }
  categories: CustomCategoryDef[]
  addCategory: (expression: string, name?: string) => CategorySaveResult
  updateCategory: (id: string, patch: { expression?: string; name?: string; enabled?: boolean }) => CategorySaveResult
  removeCategory: (id: string) => void
  toggleCategory: (id: string) => void
  onClose: () => void
}

const HELP_TEXT = `NAME? @manifold: admission, metric, metric, ...
manifold   @aV @iV @hV @wV @bV @a∞ @i∞ @h∞ @w∞ @b∞
admission  true | O | T | L | F | !expr | expr & expr | (expr)
           L = Looping (@V only)
           F = finite area at ∞ (only @a∞ on NORMAL puzzles)
metric     g i                      @V and @∞ numbers
           c a h w b                @V numbers
           r a∞ h∞ w∞ b∞            @∞ numbers
           a0 a' a''                area@∞ levels
           arithmetic  + - * /, numbers, parentheses:
           g+c+a (sum) | c*a (product) | 2*g+c | (g+c)/a
           Use fields from the selected manifold. Within a formula,
           do not mix @V and @∞ atoms. g and i count as @V atoms.
separator  ',' or '>';  '&&' = '&'

examples   @aV: !O, g, c, a          GC
           @aV: !O&T, i, c, g, a     TIC
           @a∞: !O&T, i, r, g, a∞    TIR
           @a∞: !O&F, r, a∞, g       FRA
           @a∞: !O&F&T, i, r, g, a∞  FTI
           @a∞: !O&F, g, r, a∞       FGR
           @aV: T, i, c, g, a, !O    OTI
           @aV: true, g+c+a, !O      OSum
           @aV: !O, g, 2*c+a         cost, then cycles*2+area

The name field overrides the name written in the expression; leave it
empty to keep the expression prefix or the derived name.
The admission condition filters scores; the later terms rank them.
For example, !O in admission excludes overlap; in the ranking it
prefers non-overlapping scores when the earlier terms tie.
Manifold fields not used on their own are appended as tiebreakers in
manifold order. Next comes the bot's data order (overlap, cost,
instructions, cycles, area, height, width, bounding hex, rate, @∞ values).
A tie between leaderboard and user records goes to the first tied
leaderboard record. Ties within one source share the category.`

export default function CategoryManager({
  position,
  categories,
  addCategory,
  updateCategory,
  removeCategory,
  toggleCategory,
  onClose,
}: CategoryManagerProps) {
  const rootRef = useRef<HTMLElement | null>(null)
  const [input, setInput] = useState('')
  const [nameInput, setNameInput] = useState('')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [feedback, setFeedback] = useState<{ kind: 'error' | 'warning'; text: string } | null>(null)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      const target = e.target
      if (target instanceof Element && target.closest('[data-cat-toggle]')) return
      if (rootRef.current !== null && target instanceof Node && rootRef.current.contains(target)) return
      onClose()
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [onClose])

  const trimmed = input.trim()
  const preview = useMemo(() => (trimmed === '' ? null : parseCategoryCached(trimmed)), [trimmed])
  const chain = preview !== null && preview.ok ? formatCategoryChain(preview.category) : null

  // The name field overrides the expression-derived name; empty means "keep
  // the `NAME?` prefix or the auto-derived name".
  const trimmedName = nameInput.trim()
  const explicitName = trimmedName === '' ? null : normalizeCategoryName(trimmedName)
  const nameError = trimmedName !== '' && explicitName === null
    ? 'Names are 1-8 characters: A-Z, 0-9, _ (starting with a letter)'
    : null
  const derivedName = preview !== null && preview.ok ? preview.category.name : null
  const effectiveName = explicitName ?? derivedName

  const nameConflict = useMemo(() => {
    if (effectiveName === null) return null
    if (categories.some((c) => c.id !== editingId && c.name === effectiveName)) {
      return `A custom category named ${effectiveName} already exists`
    }
    return null
  }, [effectiveName, categories, editingId])

  const officialNameWarning = effectiveName !== null && nameConflict === null && nameError === null
    && OFFICIAL_CATEGORY_NAMES.includes(effectiveName)
    ? `${effectiveName} is also an official category name`
    : null

  const canSave = preview !== null && preview.ok && nameError === null && nameConflict === null

  const submit = () => {
    if (!canSave) return
    const result = editingId !== null
      ? updateCategory(editingId, { expression: trimmed, name: nameInput })
      : addCategory(trimmed, nameInput)
    if (!result.ok) {
      setFeedback({ kind: 'error', text: result.error ?? 'Invalid expression' })
      return
    }
    setFeedback(result.warning ? { kind: 'warning', text: result.warning } : null)
    setInput('')
    setNameInput('')
    setEditingId(null)
  }

  // Only prefill the name field when the stored name is a real override: if
  // it matches what the expression derives, an empty field keeps the name in
  // sync with future expression edits.
  const startEdit = (def: CustomCategoryDef) => {
    const parsed = parseCategoryCached(def.expression)
    const derived = parsed.ok ? parsed.category.name : null
    setEditingId(def.id)
    setInput(def.expression)
    setNameInput(def.name !== derived ? def.name : '')
    setFeedback(null)
  }

  const cancelEdit = () => {
    setEditingId(null)
    setInput('')
    setNameInput('')
    setFeedback(null)
  }

  return (
    <VStack ref={rootRef} className="category-manager" style={{ top: position.top, right: position.right }}>
      <VStack className="category-manager-scroll" isScrollable>
        <div className="category-manager-header">
          <Text type="label">Custom Categories</Text>
          <IconButton
            variant="ghost"
            size="sm"
            label="Close"
            icon={<X size={15} />}
            onClick={onClose}
          />
        </div>

        <div className="category-manager-list">
          {categories.map((def) => {
            const parsed = parseCategoryCached(def.expression)
            const name = def.name
            const status = parsed.ok ? '' : `\nError: ${parsed.error}`
            return (
              <div
                key={def.id}
                className={[
                  'category-manager-row',
                  def.enabled ? '' : 'is-disabled',
                  editingId === def.id ? 'is-editing' : '',
                ].filter(Boolean).join(' ')}
              >
                <input
                  type="checkbox"
                  className="category-manager-toggle"
                  checked={def.enabled}
                  onChange={() => toggleCategory(def.id)}
                  title={def.enabled ? 'Enabled — shown in the Category column' : 'Disabled'}
                />
                <span className="category-manager-name" title={name}>{name}</span>
                <span
                  className={`category-manager-expr${parsed.ok ? '' : ' is-invalid'}`}
                  title={`${def.expression}${status}`}
                >
                  {def.expression}
                </span>
                <span className="category-manager-row-actions">
                  <IconButton
                    variant="ghost"
                    size="sm"
                    label="Edit expression"
                    tooltip="Edit expression"
                    icon={<Pencil size={12} />}
                    onClick={() => startEdit(def)}
                  />
                  <IconButton
                    variant="ghost"
                    size="sm"
                    label="Delete category"
                    tooltip="Delete category"
                    icon={<Trash2 size={12} />}
                    onClick={() => removeCategory(def.id)}
                  />
                </span>
              </div>
            )
          })}
          {categories.length === 0 && <div className="category-manager-empty">No custom categories yet.</div>}
        </div>

        <div className="category-manager-editor">
          <input
            className="category-manager-input category-manager-name-input"
            value={nameInput}
            placeholder="Name (auto)"
            spellCheck={false}
            maxLength={8}
            title="Optional name. Start with a letter and use 1–8 characters (A–Z, 0–9, _)."
            onChange={(e) => { setNameInput(e.target.value); setFeedback(null) }}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (!e.nativeEvent.isComposing && e.keyCode !== 229) submit() } }} // 229 = IME composing
          />
          <input
            className="category-manager-input"
            value={input}
            placeholder="@aV: !O, g, c, a"
            spellCheck={false}
            onChange={(e) => { setInput(e.target.value); setFeedback(null) }}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (!e.nativeEvent.isComposing && e.keyCode !== 229) submit() } }}
          />
          <Button
            variant="primary"
            size="sm"
            label={editingId !== null ? 'Save' : 'Add'}
            isDisabled={!canSave}
            onClick={submit}
          />
          {editingId !== null && (
            <Button variant="secondary" size="sm" label="Cancel" onClick={cancelEdit} />
          )}
        </div>

        {preview !== null && (
          <div className={`category-manager-preview${preview.ok ? '' : ' is-error'}`}>
            {preview.ok && chain !== null ? (
              <>
                <div className="category-manager-preview-head">
                  <span className="category-manager-preview-name">{effectiveName ?? preview.category.name}</span>
                  {explicitName === null && nameError === null && <Badge variant="neutral" label="auto name" />}
                  <span className="category-manager-preview-manifold">{preview.category.manifold.label}</span>
                </div>
                <div className="category-manager-preview-chain">
                  {chain.entries.map((entry, i) => (
                    <span key={i} className="category-manager-chain-entry">
                      {i > 0 && <span className="category-manager-chain-sep" aria-hidden="true">{'\u203A'}</span>}
                      {entry}
                    </span>
                  ))}
                </div>
                {chain.tiebreakers.length > 0 && (
                  <div className="category-manager-preview-tiebreak">
                    auto tiebreak: {chain.tiebreakers.join(' ')}
                  </div>
                )}
              </>
            ) : (
              <span>{preview.ok ? '' : preview.error}</span>
            )}
          </div>
        )}

        {nameError !== null && <div className="category-manager-note is-error">{nameError}</div>}
        {nameConflict !== null && <div className="category-manager-note is-error">{nameConflict}</div>}
        {officialNameWarning !== null && <div className="category-manager-note is-warning">{officialNameWarning}</div>}
        {feedback !== null && <div className={`category-manager-note is-${feedback.kind}`}>{feedback.text}</div>}

        <div className="category-manager-help">
          <Collapsible trigger="Syntax reference" chevronPosition="start">
            <pre>{HELP_TEXT}</pre>
          </Collapsible>
        </div>
      </VStack>
    </VStack>
  )
}
