import { describe, expect, it } from 'vitest'
import { COPY } from './copy'
import {
  HOME_NAV_ID,
  NAV_IDS,
  NAV_ITEMS,
  navItemsProblems,
  navTitle,
  type NavItem
} from './nav'

const item = (id: NavItem['id'], group: NavItem['group'] = 'main'): NavItem => ({
  id,
  group,
  startsCheck: false
})

describe('NAV_IDS', () => {
  it('is the sidebar order of Decision 3', () => {
    expect([...NAV_IDS]).toEqual([
      'home',
      'check-text',
      'check-url',
      'screenshot',
      'history',
      'settings',
      'help',
      'about'
    ])
  })

  it('HOME_NAV_ID is home', () => {
    expect(HOME_NAV_ID).toBe('home')
  })
})

describe('NAV_ITEMS', () => {
  it('has no problem', () => {
    expect(navItemsProblems(NAV_ITEMS)).toEqual([])
  })

  it('lists main entries before bottom entries, and the three check pages start a check', () => {
    expect(NAV_ITEMS.map(({ id, group }) => `${group}:${id}`)).toEqual([
      'main:home',
      'main:check-text',
      'main:check-url',
      'main:screenshot',
      'main:history',
      'main:settings',
      'bottom:help',
      'bottom:about'
    ])
    expect(NAV_ITEMS.filter((entry) => entry.startsCheck).map((entry) => entry.id)).toEqual([
      'check-text',
      'check-url',
      'screenshot'
    ])
  })

  it('has history right after screenshot, and it does not start a check', () => {
    const ids = NAV_ITEMS.map((entry) => entry.id)
    expect(ids.indexOf('history')).toBe(ids.indexOf('screenshot') + 1)
    expect(NAV_ITEMS.find((entry) => entry.id === 'history')).toEqual({
      id: 'history',
      group: 'main',
      startsCheck: false
    })
    expect(navItemsProblems(NAV_ITEMS)).toEqual([])
  })
})

describe('navItemsProblems', () => {
  it('catches a duplicate, a wrong order, a bottom entry before a main one and a missing home', () => {
    expect(navItemsProblems([item('home'), item('home'), item('settings')])).toEqual([
      'duplicate entry: home'
    ])
    expect(navItemsProblems([item('home'), item('settings'), item('check-text')])).toEqual([
      'check-text comes after settings, but NAV_IDS lists it first'
    ])
    expect(
      navItemsProblems([item('home'), item('settings', 'bottom'), item('about')])
    ).toEqual(['main entry about comes after a bottom entry'])
    expect(navItemsProblems([item('settings'), item('about', 'bottom')])).toEqual([
      'there is no home entry'
    ])
  })

  it('accepts the full list the three plans build, and a subset in order', () => {
    const full: NavItem[] = [
      item('home'),
      item('check-text'),
      item('check-url'),
      item('screenshot'),
      item('history'),
      item('settings'),
      item('help', 'bottom'),
      item('about', 'bottom')
    ]
    expect(navItemsProblems(full)).toEqual([])
    expect(navItemsProblems([item('home'), item('about', 'bottom')])).toEqual([])
  })

  it('reports every problem of a list that has several, in a fixed order', () => {
    expect(
      navItemsProblems([item('about', 'bottom'), item('about', 'bottom'), item('settings')])
    ).toEqual([
      'duplicate entry: about',
      'settings comes after about, but NAV_IDS lists it first',
      'main entry settings comes after a bottom entry',
      'there is no home entry'
    ])
  })
})

describe('navTitle', () => {
  it('is CHECKFY for home and the label otherwise', () => {
    expect(navTitle('home')).toBe(COPY.app.name)
    expect(navTitle('settings')).toBe('Settings')
    expect(navTitle('help')).toBe('Help & Support')
    for (const id of NAV_IDS) {
      expect(navTitle(id)).toBe(id === 'home' ? COPY.app.name : COPY.nav.labels[id])
    }
  })
})

describe('COPY.nav', () => {
  it('labels has exactly the NAV_IDS keys', () => {
    expect(Object.keys(COPY.nav.labels).sort()).toEqual([...NAV_IDS].sort())
  })
})
