
(function () {
    const tabAiBtn = document.getElementById('tabAiBtn');
    const tabCvBtn = document.getElementById('tabCvBtn');
    const panelAi = document.getElementById('panelAi');
    const panelCv = document.getElementById('panelCv');

    function switchTab(showAi) {
        tabAiBtn.setAttribute('aria-selected', String(showAi));
        tabCvBtn.setAttribute('aria-selected', String(!showAi));

        if (showAi) {
            panelAi.classList.remove('hidden');
            panelCv.classList.add('hidden');
            panelCv.classList.remove('flex');
            tabAiBtn.classList.add('border-primary', 'text-primary');
            tabAiBtn.classList.remove('border-transparent', 'text-on-surface-variant');
            tabCvBtn.classList.remove('border-primary', 'text-primary');
            tabCvBtn.classList.add('border-transparent', 'text-on-surface-variant');
        } else {
            panelAi.classList.add('hidden');
            panelCv.classList.remove('hidden');
            panelCv.classList.add('flex');
            tabCvBtn.classList.add('border-primary', 'text-primary');
            tabCvBtn.classList.remove('border-transparent', 'text-on-surface-variant');
            tabAiBtn.classList.remove('border-primary', 'text-primary');
            tabAiBtn.classList.add('border-transparent', 'text-on-surface-variant');
        }
    }

    tabAiBtn.addEventListener('click', function () { switchTab(true); });
    tabCvBtn.addEventListener('click', function () { switchTab(false); });

    const stageTabs = Array.from(document.querySelectorAll('.stage-tab'));
    const candidateCards = Array.from(document.querySelectorAll('.candidate-card'));
    const aiScoreFilter = document.getElementById('aiScoreFilter');
    const candidateSearch = document.getElementById('candidateSearch');
    let activeStage = 'all';

    function filterCandidates() {
        const minScore = parseInt(aiScoreFilter.value, 10) || 0;
        const query = candidateSearch.value.trim().toLowerCase();

        candidateCards.forEach(function (card) {
            const stage = card.getAttribute('data-stage') || '';
            const score = parseInt(card.getAttribute('data-score'), 10) || 0;
            const name = (card.getAttribute('data-name') || '').toLowerCase();

            const matchStage = activeStage === 'all' || stage === activeStage;
            const matchScore = score >= minScore;
            const matchQuery = !query || name.includes(query);

            card.classList.toggle('hidden', !(matchStage && matchScore && matchQuery));
        });
    }

    stageTabs.forEach(function (tab) {
        tab.addEventListener('click', function () {
            activeStage = tab.getAttribute('data-stage') || 'all';
            stageTabs.forEach(function (t) {
                const isSelected = t === tab;
                t.setAttribute('aria-selected', String(isSelected));
                t.classList.toggle('bg-primary-container', isSelected);
                t.classList.toggle('text-primary', isSelected);
                t.classList.toggle('font-title', isSelected);
                t.classList.toggle('text-on-surface-variant', !isSelected);
                t.classList.toggle('font-label', !isSelected);
            });
            filterCandidates();
        });
    });

    aiScoreFilter.addEventListener('change', filterCandidates);
    candidateSearch.addEventListener('input', filterCandidates);

    const candidateData = [
        {
            initials: 'HN',
            name: 'Nguyễn Hoàng Nam',
            meta: '0912 345 678 • nam.nguyen@gmail.com • 5 năm kinh nghiệm',
            score: '92/100 Phù hợp cao',
            skills: ['React 18', 'TypeScript', 'Next.js', 'Tailwind CSS', 'Redux Toolkit', 'RESTful API', 'CI/CD', 'Web Performance']
        },
        {
            initials: 'TV',
            name: 'Trần Thảo Vy',
            meta: '0987 654 321 • thaovy.tran@gmail.com • 4 năm kinh nghiệm',
            score: '88/100 Phù hợp cao',
            skills: ['React', 'Tailwind CSS', 'Redux', 'TypeScript', 'Figma', 'Storybook']
        },
        {
            initials: 'MQ',
            name: 'Lê Minh Quân',
            meta: '0903 112 233 • minhquan.le@gmail.com • 3.5 năm kinh nghiệm',
            score: '85/100 Phù hợp cao',
            skills: ['TypeScript', 'React', 'GraphQL', 'Apollo Client', 'Jest']
        },
        {
            initials: 'NH',
            name: 'Phạm Ngọc Hân',
            meta: '0938 776 554 • ngochan.pham@gmail.com • 3 năm kinh nghiệm',
            score: '78/100 Khá phù hợp',
            skills: ['React', 'JavaScript', 'REST API', 'Ant Design', 'Git']
        },
        {
            initials: 'QH',
            name: 'Đỗ Quang Huy',
            meta: '0979 445 889 • quanghuy.do@gmail.com • 4.5 năm kinh nghiệm',
            score: '90/100 Phù hợp cao',
            skills: ['React', 'Next.js', 'Design System', 'TypeScript', 'Playwright']
        }
    ];

    candidateCards.forEach(function (card) {
        card.addEventListener('click', function () {
            candidateCards.forEach(function (c) {
                c.classList.remove('border-2', 'border-primary', 'shadow-sm');
                c.classList.add('border', 'border-border');
            });
            card.classList.remove('border', 'border-border');
            card.classList.add('border-2', 'border-primary', 'shadow-sm');

            const idx = parseInt(card.getAttribute('data-candidate-id'), 10) || 0;
            const data = candidateData[idx];
            if (!data) return;

            document.querySelector('#detailAvatar span').textContent = data.initials;
            document.getElementById('detailName').textContent = data.name;
            document.getElementById('detailMeta').textContent = data.meta;
            document.querySelector('#detailScoreBadge span:last-child').textContent = data.score;

            const skillsEl = document.getElementById('detailSkills');
            skillsEl.innerHTML = '';
            data.skills.forEach(function (skill) {
                const span = document.createElement('span');
                span.className = 'px-2.5 py-1 rounded-md bg-surface-container text-on-surface font-label text-label-md';
                span.textContent = skill;
                skillsEl.appendChild(span);
            });
        });
    });
})();
