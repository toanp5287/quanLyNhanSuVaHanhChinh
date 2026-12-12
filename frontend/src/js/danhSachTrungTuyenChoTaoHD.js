
(function () {
    const tabs = Array.from(document.querySelectorAll('.queue-tab'));
    const rows = Array.from(document.querySelectorAll('#hiredTableBody tr'));

    tabs.forEach(function (tab) {
        tab.addEventListener('click', function () {
            const filter = tab.getAttribute('data-filter') || 'all';
            tabs.forEach(function (t) {
                const active = t === tab;
                t.setAttribute('aria-selected', String(active));
                t.classList.toggle('bg-primary-container', active);
                t.classList.toggle('text-primary', active);
                t.classList.toggle('font-title', active);
                t.classList.toggle('text-on-surface-variant', !active);
                t.classList.toggle('font-label', !active);
            });

            rows.forEach(function (row) {
                const status = row.getAttribute('data-status') || '';
                row.classList.toggle('hidden', filter !== 'all' && status !== filter);
            });
        });
    });
})();
