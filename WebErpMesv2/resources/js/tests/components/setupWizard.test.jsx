import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import SetupWizard from '../../components/SetupWizard';

it('reviews saved payment terms without submitting them on the way back to the budget', () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    try {
        render(<SetupWizard
            endpoints={{}}
            initial={{ firstStep: 8 }}
            trans={{ previous: 'Previous', next: 'Next', finish: 'Finish' }}
        />);

        for (let step = 8; step > 3; step--) {
            fireEvent.click(screen.getByRole('button', { name: 'Previous' }));
        }
        expect(screen.getByDisplayValue('NET30')).toBeDisabled();

        for (let step = 3; step < 8; step++) {
            fireEvent.click(screen.getByRole('button', { name: 'Next' }));
        }
        expect(screen.getByRole('button', { name: 'Finish' })).toBeEnabled();
        expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
        fetchSpy.mockRestore();
    }
});
