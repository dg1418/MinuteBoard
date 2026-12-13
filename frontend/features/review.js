'use strict';

function bindReviewFeature({ state, adapter, main, dialog, route, perform, acceptSnapshot, render, notify, showError }, meetings) {
  const { $, badge, button, changes, closeButton, diffHead, esc, icon, showDialog } = BoardUI;
  const { taskFields, readTask } = TaskFeature;
  let selection;

  function openReview() {
    const result = meetings.activeAnalysis(route().meeting);
    if (!result?.proposals.length || result.resolution) return;
    selection = new Set(result.proposals.map(proposal => proposal.id));
    const kinds = { create: '신규', update: '변경', complete: '완료' };
    const cards = result.proposals.map((proposal, index) => '<section class="proposal"><div class="proposal-top"><input type="checkbox" checked data-proposal="' +
      index + '" aria-label="' + esc(proposal.after.title) + ' 선택"><h3>' + badge(kinds[proposal.kind], 'proposal-' + proposal.kind) + ' ' +
      esc(proposal.after.title) + (proposal.taskId ? ' <code>#' + esc(proposal.taskId) + '</code>' : '') + '</h3></div><div class="proposal-body">' +
      '<div class="diff-grid" data-preview="' + index + '">' + diffHead() + changes(proposal.before, proposal.after, proposal.kind === 'create') +
      '</div><blockquote>' + icon('note') + '<span>' + esc(proposal.evidence) + '</span></blockquote><details class="edit-proposal" data-editor="' + index +
      '"><summary>변경값 수정</summary><fieldset>' + taskFields(proposal.after, index + '-') + '</fieldset></details></div></section>').join('');
    showDialog(dialog, '<form id="review-form" novalidate><header class="dialog-head"><div><h2 id="dialog-title" tabindex="-1"><span class="hero-icon compact">' +
      icon('sparkle') + '</span>변경사항 검토 ' + badge(result.engine === 'sample' ? '샘플 분석' : 'AI 분석', 'analysis-badge') +
      '</h2><p>업무 변경 제안과 회의록 근거를 확인하세요.</p></div>' + closeButton() +
      '</header><div class="dialog-body"><p class="error dialog-error" role="alert" hidden></p><div class="proposal-heading"><strong>제안된 변경안 ' +
      badge(result.proposals.length + '건') + '</strong>' + button('전체 해제', 'select-all', 'text-button') + '</div>' + cards +
      '</div><footer class="dialog-footer"><span id="selected-count"></span><div class="footer-actions">' +
      button('전체 거부', 'reject', 'secondary') + button('취소', 'close', 'secondary') + '<button class="button primary" id="apply" type="submit">' + icon('sparkle') +
      '선택 항목 적용</button></div></footer></form>');
    updateSelection();
  }

  function updateSelection() {
    $('#selected-count').textContent = selection.size + '개 선택됨';
    $('#apply').disabled = selection.size === 0;
    dialog.querySelector('[data-action="select-all"]').textContent = selection.size === state.analysis.proposals.length ? '전체 해제' : '전체 선택';
  }

  async function resolveReview(approved) {
    await perform(async () => {
      acceptSnapshot(await adapter.resolve(state.analysis.id, { approved }));
      state.analysis.resolution = approved.length ? '선택한 ' + approved.length + '건을 칸반에 반영했습니다.' : '변경안을 모두 거부했습니다.';
      meetings.storeLocalAnalysis(state.analysis);
      dialog.close();
      render();
      notify(state.analysis.resolution);
    });
  }

  main.addEventListener('click', event => {
    if (!state.busy && event.target.closest('[data-action="review"]')) openReview();
  });

  dialog.addEventListener('submit', event => {
    const form = event.target;
    if (form.id !== 'review-form') return;
    event.preventDefault();
    if (state.busy) return;
    if (!selection.size) return;
    const approved = [];
    for (const [index, proposal] of state.analysis.proposals.entries()) {
      if (!selection.has(proposal.id)) continue;
      try {
        const after = readTask(form, index + '-');
        if (proposal.kind === 'complete' && after.status !== 'done') throw new Error('완료 제안의 상태는 DONE이어야 합니다.');
        approved.push({ id: proposal.id, after });
      } catch (error) {
        dialog.querySelector('[data-editor="' + index + '"]').open = true;
        showError(proposal.after.title + ' · ' + error.message);
        return;
      }
    }
    void resolveReview(approved);
  });

  dialog.addEventListener('click', event => {
    if (state.busy) return;
    const action = event.target.closest('[data-action]')?.dataset.action;
    if (action === 'reject') void resolveReview([]);
    if (action === 'select-all') {
      const all = selection.size !== state.analysis.proposals.length;
      selection = new Set(all ? state.analysis.proposals.map(proposal => proposal.id) : []);
      dialog.querySelectorAll('[data-proposal]').forEach(input => { input.checked = all; });
      updateSelection();
    }
  });

  dialog.addEventListener('input', event => {
    const target = event.target;
    if (target.dataset.proposal !== undefined) {
      const id = state.analysis.proposals[Number(target.dataset.proposal)].id;
      if (target.checked) selection.add(id);
      else selection.delete(id);
      updateSelection();
    }
    const editor = target.closest('[data-editor]');
    if (editor) {
      const index = Number(editor.dataset.editor);
      const proposal = state.analysis.proposals[index];
      try {
        const after = readTask(target.form, index + '-');
        dialog.querySelector('[data-preview="' + index + '"]').innerHTML = diffHead() +
          changes(proposal.before, after, proposal.kind === 'create');
      } catch {
        // Leave the last valid comparison visible while the user edits an incomplete field.
      }
    }
  });
}
