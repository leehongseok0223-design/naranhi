# 나란히 Windows 연구 도구

K-Dense Scientific Agent Skills의 절차를 참고해 로컬 도구로 구현했습니다. MIT 라이선스와 저작권 안내는 LICENSE.txt에 포함합니다.

- [Citation Management](https://skills.sh/k-dense-ai/scientific-agent-skills/citation-management)에서 메타데이터 점검과 중복 후보 확인 절차를 적용했습니다.
- [Literature Review](https://skills.sh/k-dense-ai/scientific-agent-skills/literature-review)에서 질문과 기준 설정, 문헌별 판단과 배제 사유, 근거 추적 절차를 적용했습니다.
- [참조한 소스](https://github.com/K-Dense-AI/scientific-agent-skills/tree/06ce43d059369d7e1d7c3dad9f9df57c120f9368/skills)

두 도구는 현재 보관함에서 필터링된 PDF를 대상으로 하며 실행 중 외부 요청이나 모델 호출을 하지 않습니다. 같은 연구에 관한 PDF가 여러 개일 수 있습니다. 문헌 검토 시 연구 단위와 배제 사유를 직접 대조하세요.

PDF 서지정보 및 첫 쪽에서 찾은 DOI 후보는 외부에서 검증하지 않습니다. 저장한 번역문 발췌는 원문 인용과 구분하며 이미지 영역은 PDF 쪽과 위치로 표시합니다.
