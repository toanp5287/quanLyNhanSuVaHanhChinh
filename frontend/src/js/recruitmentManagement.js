
(function () {
    const drawer = document.getElementById('createJobDrawer');
    const backdrop = document.getElementById('drawerBackdrop');
    const openBtn = document.getElementById('openDrawerBtn');
    const closeBtn = document.getElementById('closeDrawerBtn');
    const cancelBtn = document.getElementById('cancelDrawerBtn');
    const aiWriteBtn = document.getElementById('aiWriteJdBtn');
    const jdTextarea = document.getElementById('jdTextarea');
    const jobTitleInput = document.getElementById('jobTitleInput');
    const departmentSelect = document.getElementById('departmentSelect');
    const headcountInput = document.getElementById('headcountInput');
    const equipmentSelect = document.getElementById('equipmentSelect');
    const createJobForm = document.getElementById('createJobForm');
    const searchInput = document.getElementById('searchInput');
    const statusFilter = document.getElementById('statusFilter');
    const tableBody = document.getElementById('jobsTableBody');
    const tableCountLabel = document.getElementById('tableCountLabel');

    function openDrawer() {
        drawer.classList.remove('hidden');
        backdrop.classList.remove('hidden');
    }

    function closeDrawer() {
        drawer.classList.add('hidden');
        backdrop.classList.add('hidden');
    }

    openBtn.addEventListener('click', openDrawer);
    closeBtn.addEventListener('click', closeDrawer);
    cancelBtn.addEventListener('click', closeDrawer);
    backdrop.addEventListener('click', closeDrawer);

    aiWriteBtn.addEventListener('click', function () {
        const title = jobTitleInput.value.trim() || 'Chuyên viên';
        const dept = departmentSelect.value;
        jdTextarea.value =
            'Vị trí: ' + title + ' (' + dept + ')\n' +
            '• Trực tiếp tham gia thiết kế, phát triển và vận hành các tính năng cốt lõi trên nền tảng HR SaaS.\n' +
            '• Phối hợp liên phòng ban để tối ưu trải nghiệm người dùng và hiệu năng hệ thống.\n' +
            '• Yêu cầu: Tối thiểu 3 năm kinh nghiệm thực tế, tư duy giải quyết vấn đề tốt và chủ động trong công việc.';
    });

    function filterRows() {
        const query = searchInput.value.trim().toLowerCase();
        const status = statusFilter.value;
        const rows = Array.from(tableBody.querySelectorAll('tr'));
        let visibleCount = 0;

        rows.forEach(function (row) {
            const rowTitle = (row.getAttribute('data-title') || '').toLowerCase();
            const rowStatus = row.getAttribute('data-status') || '';
            const matchesQuery = !query || rowTitle.includes(query);
            const matchesStatus = status === 'all' || rowStatus === status;
            const show = matchesQuery && matchesStatus;
            row.classList.toggle('hidden', !show);
            if (show) visibleCount++;
        });

        tableCountLabel.textContent = 'Hiển thị ' + visibleCount + ' / ' + rows.length + ' tin tuyển dụng';
    }

    searchInput.addEventListener('input', filterRows);
    statusFilter.addEventListener('change', filterRows);

    createJobForm.addEventListener('submit', function (e) {
        e.preventDefault();
        const title = jobTitleInput.value.trim();
        if (!title) return;

        const dept = departmentSelect.value;
        const count = Math.max(1, parseInt(headcountInput.value, 10) || 1);
        const equipment = equipmentSelect.value;

        const tr = document.createElement('tr');
        tr.className = 'hover:bg-surface-dim transition-colors';
        tr.setAttribute('data-title', title);
        tr.setAttribute('data-status', 'Đang tuyển');
        tr.innerHTML =
            '<td class="py-4 px-4"><div class="flex flex-col gap-0.5">' +
            '<span data-design-text-token="title-sm" class="font-title text-title-sm text-on-surface"></span>' +
            '<span data-design-text-token="label-md" class="font-label text-label-md text-text-muted">Toàn thời gian • TP. Hồ Chí Minh</span>' +
            '</div></td>' +
            '<td class="py-4 px-4"><span data-design-text-token="body-sm" class="font-body text-body-sm text-on-surface-variant"></span></td>' +
            '<td class="py-4 px-4"><div class="flex items-center gap-2">' +
            '<span data-design-text-token="title-sm" class="font-title text-title-sm text-on-surface tabular-nums">0/' + count + '</span>' +
            '<div class="w-14 h-1.5 rounded-full bg-surface-container overflow-hidden"><div class="h-full bg-primary rounded-full" style="width: 0%;"></div></div>' +
            '</div></td>' +
            '<td class="py-4 px-4"><div class="flex flex-wrap items-center gap-1.5">' +
            '<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-surface-container text-on-surface-variant font-label text-label-md tabular-nums">0 Tổng CV</span>' +
            '<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-primary-container text-primary font-label text-label-md tabular-nums"><span class="material-symbols-outlined text-body-sm">auto_awesome</span>0 Đạt AI</span>' +
            '</div></td>' +
            '<td class="py-4 px-4"><div class="inline-flex items-center gap-1.5 text-on-surface-variant font-body text-body-sm"><span class="material-symbols-outlined text-headline-sm text-text-muted">laptop_mac</span><span></span></div></td>' +
            '<td class="py-4 px-4"><span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-success-container text-on-success-container font-label text-label-md"><span class="w-1.5 h-1.5 rounded-full bg-success"></span>Đang tuyển</span></td>' +
            '<td class="py-4 px-4 text-right"><div class="inline-flex items-center justify-end gap-1">' +
            '<button type="button" title="Xem chi tiết" class="p-1.5 rounded-md text-text-muted hover:text-primary hover:bg-primary-container transition-colors"><span class="material-symbols-outlined text-headline-sm">visibility</span></button>' +
            '<button type="button" title="Chỉnh sửa" class="p-1.5 rounded-md text-text-muted hover:text-on-surface hover:bg-surface-container transition-colors"><span class="material-symbols-outlined text-headline-sm">edit</span></button>' +
            '<button type="button" title="Tùy chọn khác" class="p-1.5 rounded-md text-text-muted hover:text-on-surface hover:bg-surface-container transition-colors"><span class="material-symbols-outlined text-headline-sm">more_horiz</span></button>' +
            '</div></td>';

        tr.querySelector('td:nth-child(1) span[data-design-text-token="title-sm"]').textContent = title;
        tr.querySelector('td:nth-child(2) span').textContent = dept;
        tr.querySelector('td:nth-child(5) span:last-child').textContent = equipment;

        tableBody.prepend(tr);
        filterRows();
        closeDrawer();
    });
})();
