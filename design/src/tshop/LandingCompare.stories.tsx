import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'

import type { Mode } from './Chrome.tsx'
import { LandingBento } from './LandingBento.tsx'
import { LandingDeck } from './LandingDeck.tsx'
import type { LandingViewport } from './landingData.ts'
import { LandingSunburst } from './LandingSunburst.tsx'

const STORYBOOK_LIVE_DEMO_URL = 'https://tshop.dev/demo/'

const CONCEPTS = [
  { id: 'sunburst', label: '1 · eShop Sunburst' },
  { id: 'deck', label: '2 · Handheld Deck' },
  { id: 'bento', label: '3 · Editorial Bento' },
] as const

type ConceptId = (typeof CONCEPTS)[number]['id']

interface CompareProps {
  initialConcept?: ConceptId
  initialMode?: Mode
  initialViewport?: LandingViewport
  initialSafari?: boolean
}

function LandingConceptCompare({
  initialConcept = 'sunburst',
  initialMode = 'day',
  initialViewport = 'desktop',
  initialSafari = false,
}: CompareProps) {
  const [concept, setConcept] = useState<ConceptId>(initialConcept)
  const [mode, setMode] = useState<Mode>(initialMode)
  const [viewport, setViewport] = useState<LandingViewport>(initialViewport)
  const [safari, setSafari] = useState<boolean>(initialSafari)

  return (
    <div>
      <div className="ts-lp-compare-bar" role="toolbar" aria-label="Compare landing page concepts">
        <div className="ts-lp-compare-bar__group">
          {CONCEPTS.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`ts-lp-compare-pill${concept === item.id ? ' is-active' : ''}`}
              onClick={() => setConcept(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="ts-lp-compare-bar__group">
          <button
            type="button"
            className={`ts-lp-compare-pill${mode === 'day' ? ' is-active' : ''}`}
            onClick={() => setMode('day')}
          >
            Day
          </button>
          <button
            type="button"
            className={`ts-lp-compare-pill${mode === 'night' ? ' is-active' : ''}`}
            onClick={() => setMode('night')}
          >
            Night
          </button>
          <button
            type="button"
            className={`ts-lp-compare-pill${viewport === 'desktop' ? ' is-active' : ''}`}
            onClick={() => setViewport('desktop')}
          >
            Desktop
          </button>
          <button
            type="button"
            className={`ts-lp-compare-pill${viewport === 'mobile' ? ' is-active' : ''}`}
            onClick={() => setViewport('mobile')}
          >
            Mobile
          </button>
          <button
            type="button"
            className={`ts-lp-compare-pill${safari ? ' is-active' : ''}`}
            onClick={() => setSafari((prev) => !prev)}
          >
            Safari: {safari ? 'On (no demo btn)' : 'Off'}
          </button>
        </div>
      </div>

      {renderConcept(concept, {
        mode,
        viewport,
        demoSrc: STORYBOOK_LIVE_DEMO_URL,
        forceSafari: safari,
      })}
    </div>
  )
}

function renderConcept(
  concept: ConceptId,
  props: {
    mode: Mode
    viewport: LandingViewport
    demoSrc: string
    forceSafari: boolean
  },
) {
  switch (concept) {
    case 'sunburst':
      return <LandingSunburst {...props} />
    case 'deck':
      return <LandingDeck {...props} />
    case 'bento':
      return <LandingBento {...props} />
    default: {
      const never: never = concept
      return never
    }
  }
}

const meta = {
  title: 'Landing Page/Compare All Three',
  component: LandingConceptCompare,
  parameters: { layout: 'fullscreen' },
  args: {
    initialConcept: 'sunburst',
    initialMode: 'day',
    initialViewport: 'desktop',
    initialSafari: false,
  },
} satisfies Meta<typeof LandingConceptCompare>

export default meta

type Story = StoryObj<typeof meta>

/** Interactive switcher to compare all 3 landing page concepts across Day/Night, Desktop/Mobile, and Safari mode. */
export const InteractiveSwitcher: Story = {}
