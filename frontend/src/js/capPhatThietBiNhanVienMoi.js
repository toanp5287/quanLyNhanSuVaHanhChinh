
(function () {
    const cards = Array.from(document.querySelectorAll('.queue-card'));
    const employees = [
        {
            initials: 'HN',
            name: 'Nguyễn Hoàng Nam',
            meta: 'Kỹ thuật (Engineering) • Hợp đồng thử việc đã ký • Nhận việc 21/12/2026'
        },
        {
            initials: 'MQ',
            name: 'Lê Minh Quân',
            meta: 'Kỹ thuật (Engineering) • Hợp s thử việc đã ký • Nhận việc 28/12/2026'
        },
        {
            initials: 'TV',
            name: 'Trần Thảo Vy',
            meta: 'Thiết kế (Design) • Hợp đồng thử việc đã ký • Nhận việc 04/01/2027'
        },
        {
            initials: 'QH',
            name: 'Đỗ Quang Huy',
            meta: 'Sản phẩm (Product) • Đã bàn giao thiết bị • Nhận việc 15/12/2026'
        }
    ];

    cards.forEach(function (card) {
        card.addEventListener('click', function () {
            cards.forEach(function (c) {
                c.classList.remove('border-2', 'border-primary', 'shadow-sm');
                c.classList.add('border', 'border-border');
            });
            card.classList.remove('border', 'border-border');
            card.classList.add('border-2', 'border-primary', 'shadow-sm');

            const idx = parseInt(card.getAttribute('data-emp-index'), 10) || 0;
            const emp = employees[idx];
            if (!emp) return;

            document.querySelector('#assetAvatar span').textContent = emp.initials;
            document.getElementById('assetEmpName').textContent = emp.name;
            document.getElementById('assetEmpMeta').textContent = emp.meta;
        });
    });

    const completeBtn = document.getElementById('completeHandoverBtn');
    completeBtn.addEventListener('click', function () {
        completeBtn.querySelector('span:last-child').textContent = 'Đã xuất Biên bản & Hoàn tất Onboarding ✓';
        completeBtn.classList.remove('bg-primary', 'hover:bg-primary-hover');
        completeBtn.classList.add('bg-success');
    });
})();
