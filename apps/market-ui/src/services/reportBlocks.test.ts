import { describe, it, expect } from 'vitest';
import {
    splitBlocks, joinBlocks, replaceBlock, deleteBlock, moveBlock, insertBlockAfter,
    startHistory, recordEdit, undoEdit, redoEdit,
} from './reportBlocks';

const MD = '## A\n\nFirst para [1].\n\nSecond para [2].\n\n- x\n- y\n';
const texts = (md: string) => splitBlocks(md).map(b => b.text);

describe('reportBlocks edits', () => {
    it('replaceBlock changes one block and keeps its neighbours byte-identical', () => {
        expect(replaceBlock(MD, 1, 'Edited [1].')).toBe(MD.replace('First para [1].', 'Edited [1].'));
    });

    it('replaceBlock keeps CRLF documents CRLF and drops trailing newlines from the textarea', () => {
        const crlf = MD.replace(/\n/g, '\r\n');
        const out = replaceBlock(crlf, 1, 'Line one\nline two\n\n');
        expect(out).toBe(crlf.replace('First para [1].', 'Line one\r\nline two'));
        expect(out.replace(/\r\n/g, '')).not.toContain('\n');
    });

    it('replaceBlock with empty text deletes the block', () => {
        expect(texts(replaceBlock(MD, 1, '  \n'))).toEqual(['## A', 'Second para [2].', '- x\n- y']);
    });

    it('deleteBlock keeps the document ending and never glues neighbours', () => {
        expect(deleteBlock(MD, 3)).toBe('## A\n\nFirst para [1].\n\nSecond para [2].\n');
        const glued = 'Para\n- a\n- b\n\nNext\n';
        expect(texts(glued)).toEqual(['Para', '- a\n- b', 'Next']);
        expect(texts(deleteBlock(glued, 1))).toEqual(['Para', 'Next']);
    });

    it('moveBlock swaps contents, is undone by the opposite move, and ignores the edges', () => {
        const down = moveBlock(MD, 1, 1);
        expect(texts(down)).toEqual(['## A', 'Second para [2].', 'First para [1].', '- x\n- y']);
        expect(moveBlock(down, 2, -1)).toBe(MD);
        expect(moveBlock(MD, 0, -1)).toBe(MD);
        expect(moveBlock(MD, 3, 1)).toBe(MD);
        expect(texts(moveBlock('Para\n- a\n', 0, 1))).toEqual(['- a', 'Para']);
    });

    it('insertBlockAfter adds a paragraph in the middle and at the end', () => {
        expect(texts(insertBlockAfter(MD, 1, 'New.'))).toEqual(['## A', 'First para [1].', 'New.', 'Second para [2].', '- x\n- y']);
        const end = insertBlockAfter('Only', 0, 'New.');
        expect(end).toBe('Only\n\nNew.');
        expect(joinBlocks(splitBlocks(end))).toBe(end);
    });
});

describe('reportBlocks history', () => {
    it('undo and redo walk the recorded snapshots; a new edit clears redo', () => {
        let h = startHistory('a');
        h = recordEdit(h, 'b');
        h = recordEdit(h, 'c');
        expect(recordEdit(h, 'c')).toBe(h);
        h = undoEdit(h);
        expect(h.present).toBe('b');
        h = undoEdit(undoEdit(h));
        expect(h.present).toBe('a');
        h = redoEdit(h);
        expect(h.present).toBe('b');
        h = recordEdit(h, 'd');
        expect(h.future).toEqual([]);
        expect(redoEdit(h)).toBe(h);
        expect(h.past).toEqual(['a', 'b']);
    });
});
