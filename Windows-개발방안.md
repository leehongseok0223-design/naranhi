# 나란히 Windows 개발 방안

보관함에서 논문 한 편을 고르고 서지를 확인한 뒤, 원문과 번역을 대조해 근거를 남기고 인용까지 이어 가는 흐름을 우선한다.

## 참고한 제품과 적용 방향

| 사용자 작업 | 공식 문서에서 확인한 동작 | 나란히 적용 방향 |
| --- | --- | --- |
| 자료 정리 | [Zotero 컬렉션과 태그](https://www.zotero.org/support/collections_and_tags)는 한 자료를 여러 하위 컬렉션에 넣을 수 있다. | 논문과 폴더 간 연결을 별도로 저장해 여러 과제에서 동일한 메모·번역을 공유한다. |
| 서지 확인 | [Zotero PDF 서지 검색](https://www.zotero.org/support/retrieve_pdf_metadata)과 [Moonlight 라이브러리](https://docs.themoonlight.io/ko/articles/1983859-raibeureori)는 가져온 논문의 정보를 추출한다. | PDF에서 식별자를 찾고 조회 후보를 원문과 대조한다. 저자·연도·권호·쪽수의 출처와 사용자가 고친 항목을 각각 기록한다. |
| 읽기 | [Moonlight 번역](https://docs.themoonlight.io/articles/5160799-translation)은 자동 번역과 문장 번역, 원문 대조를 제공한다. | 원본 양식을 기본으로 두고 번역 단락을 가리키면 대응하는 원문 위치에 표시한다. |
| 근거 수집 | [Zotero PDF 및 노트](https://www.zotero.org/support/pdf_reader)는 주석을 노트에 넣고 해당 쪽을 다시 연다. | 원문, 번역, PDF 쪽, 인쇄 쪽, 영역 좌표를 함께 저장하고 하나의 근거표에서 비교한다. |
| 분석과 글쓰기 | [Moonlight 연구 기능](https://www.themoonlight.io/ko)은 그림 설명과 문답을, [Zotero 문서 편집기 연동](https://www.zotero.org/support/word_processor_integration)은 인용과 참고문헌 관리를 지원한다. | 답변의 출처를 클릭해 검증한 뒤 인용한다. 장기적으로 Zotero에 자료와 주석을 보내 Word 인용을 이어 간다. |

## 우선순위와 검증 조건

1. **서지 정확도** — 이번 버전의 KCI 상세 주소·ART 번호, RIS, Crossref DOI·제목 후보 조회를 시작점으로 삼는다. [KCI 공식 검색](https://www.kci.go.kr/kciportal/po/openapi/openApiConnSearch.kci)은 인증키를 등록한 경우에 한해 제목·저자 검색으로 확장한다. [Crossref](https://www.crossref.org/documentation/retrieve-metadata/rest-api/)의 인쇄 연도와 최초 공개 연도를 분리한다. DOI가 같으면 같은 논문 후보로, 제목만 같으면 검토 대상으로 둔다. 한글·영문 저자 순서, 동명 논문, DOI 누락, 온라인 선출판을 회귀 테스트한다.
2. **원문 대조** — PDF.js의 문자 좌표와 OCR 좌표를 쪽별로 보존한다. 두 단 본문, 표 제목, 각주, 수식, 회전 페이지를 따로 검증한다. 글자가 지나치게 작아지는 단락은 확장 보기로 연다. 번역본을 내보낼 때 선택 가능한 텍스트를 추가한다.
3. **보관함 확장** — 현재 단일 폴더를 다중 컬렉션으로 바꾸기 전 백업·복원과 드라이브 이전을 함께 검증한다. 자료 ID와 파일 해시를 분리해 같은 논문의 출판본·저자 원고를 묶는다. 기존 서지·메모·쪽별 번역 개수가 이전 후에도 같아야 한다.
4. **근거와 인용** — 현재 채팅은 선택된 일부 쪽에 근거한다. 로컬 문단 검색과 인용문 대조를 추가하고, 출처가 없는 주장은 표시한다. APA 초안은 CSL 기반 서식으로 발전시키고 RIS·BibTeX·CSL JSON 내보내기와 Zotero 연계를 검증한다.

## 실제 사용 시 유의점

- 서지 조회에서 KCI 주소는 ART 번호만, 제목·DOI는 해당 질의만 보낸다. 공개 페이지의 인용 형식이 바뀌거나 접근이 제한되면 RIS 가져오기를 사용한다.
- 편집한 서지를 다른 후보로 교체하기 전 DOI와 저자를 확인한다. 자동 추출만으로 모든 국내외 논문의 서지 완전성을 보장할 수 없다.
- 현재 Windows 버전은 Go와 Edge 앱 창으로 실행한다. 동일한 보관함을 여러 버전에서 동시에 편집하지 않는다. 개인정보 보호 모드에서는 외부 조회·번역·질문을 중단한다.