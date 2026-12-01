import { describe, it, expect } from 'vitest'
import { findPlaceChannel } from './eventPlace'

const CH = [
	{ id: 'v1', name: 'Le comptoir', type: 'voice' },
	{ id: 't1', name: 'son', type: 'text' },
	{ id: 't2', name: 'tournoi', type: 'text' },
	{ id: 'v2', name: 'Le comptoir du soir', type: 'voice' },
]

describe('lieu d’un événement : un salon ou une vraie adresse ?', () => {
	it('« Salon vocal « Le comptoir » » : le salon (plus de recherche OpenStreetMap)', () => {
		expect(findPlaceChannel('Salon vocal « Le comptoir »', CH)?.id).toBe('v1')
	})
	it('« #tournoi » : le salon', () => { expect(findPlaceChannel('Salon vocal #tournoi', CH)?.id).toBe('t2') })
	it('le nom le plus long gagne', () => { expect(findPlaceChannel('vocal Le comptoir du soir', CH)?.id).toBe('v2') })
	it('une vraie adresse qui porte le nom d’un salon garde sa carte', () => {
		expect(findPlaceChannel('Le Comptoir, 3 rue des Lices, Angers', CH)).toBeNull()
	})
	it('un nom de salon DANS un mot ne compte pas (« son » dans « Maison »)', () => {
		expect(findPlaceChannel('Salon de la Maison des jeunes', CH)).toBeNull()
	})
	it('rien, une adresse web : rien', () => {
		expect(findPlaceChannel('', CH)).toBeNull()
		expect(findPlaceChannel(null, CH)).toBeNull()
		expect(findPlaceChannel('https://exemple.org/salon/le-comptoir', CH)).toBeNull()
	})
	it('un nom de salon avec des caractères spéciaux ne casse rien', () => {
		expect(findPlaceChannel('salon (test)', [{ id: 'x', name: '(test)' }])?.id).toBe('x')
	})
})
