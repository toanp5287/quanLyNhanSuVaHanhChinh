
(function () {
    const toggleBtn = document.getElementById('offerConfirmToggle');
    const togglePill = document.getElementById('offerConfirmPill');
    const readyBadge = document.getElementById('readyStatusBadge');
    const submitBtn = document.getElementById('submitOfferBtn');
    const cccdUploadBox = document.getElementById('cccdUploadBox');
    let confirmed = true;

    toggleBtn.addEventListener('click', function () {
        confirmed = !confirmed;
        toggleBtn.setAttribute('aria-pressed', String(confirmed));
        if (confirmed) {
            toggleBtn.classList.add('border-success', 'bg-success-container', 'text-on-success-container');
            toggleBtn.classList.remove('border-border', 'bg-surface-dim', 'text-on-surface-variant');
            togglePill.textContent = 'Đã xác nhận';
            togglePill.classList.add('bg-success', 'text-on-primary');
            togglePill.classList.remove('bg-surface-container', 'text-on-surface-variant');
            readyBadge.classList.add('bg-success-container', 'text-on-success-container');
            readyBadge.classList.remove('bg-warning-container', 'text-on-warning-container');
            readyBadge.querySelector('span:last-child').textContent = 'Sẵn sàng tạo hợp đồng';
        } else {
            toggleBtn.classList.remove('border-success', 'bg-success-container', 'text-on-success-container');
            toggleBtn.classList.add('border-border', 'bg-surface-dim', 'text-on-surface-variant');
            togglePill.textContent = 'Chờ xác nhận';
            togglePill.classList.remove('bg-success', 'text-on-primary');
            togglePill.classList.add('bg-surface-container', 'text-on-surface-variant');
            readyBadge.classList.remove('bg-success-container', 'text-on-success-container');
            readyBadge.classList.add('bg-warning-container', 'text-on-warning-container');
            readyBadge.querySelector('span:last-child').textContent = 'Chờ ứng viên xác nhận Offer';
        }
    });

    cccdUploadBox.addEventListener('click', function () {
        document.getElementById('cccdNumber').value = '079095012345';
        document.getElementById('cccdIssueDate').value = '15/08/2021';
        document.getElementById('cccdIssuePlace').value = 'Cục Cảnh sát QLHC về TTXH';
        document.getElementById('permanentAddress').value = '128 Nguyễn Thị Minh Khai, Phường Võ Thị Sáu, Quận 3, TP. Hồ Chí Minh';
    });

    submitBtn.addEventListener('click', function () {
        submitBtn.querySelector('span').textContent = 'Đã lưu & chuyển sang Hợp đồng ✓';
        submitBtn.classList.remove('bg-primary', 'hover:bg-primary-hover');
        submitBtn.classList.add('bg-success');
    });
})();
