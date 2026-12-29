# 나란히 오디오북 구성 요소

- [pblsketch/audiobook-maker](https://github.com/pblsketch/audiobook-maker/tree/12c86ed8e177e8d7c8a367cad597370969cfdfce/audiobook-maker)에서 본문 정리 및 장 나누기 함수, 플레이어 템플릿과 효과음을 가져왔습니다. Copyright (c) 2026 pblsketch. [MIT 라이선스](LICENSE).
- 원작은 성균관대학교 국어국문학과 노대원 교수의 [글숨](https://daewonnoh.github.io/geulsum/)을 참고했습니다.
- `supertonic_helper.py`는 같은 저장소의 Supertone 예제 코드를 CPU 전용으로 수정했습니다. Copyright (c) 2025 Supertone Inc. [MIT 라이선스](LICENSE-supertonic-code-MIT.txt).
- 모델 가중치는 포함하지 않습니다. [Supertonic 3](https://huggingface.co/Supertone/supertonic-3)의 이용 조건은 모델과 함께 제공되는 BigScience Open RAIL-M 라이선스를 참조하세요.
- 원작의 배경음은 Freesound의 CC0 1.0 녹음을 반복용으로 편집한 것입니다. 빗소리 [davenatale](https://freesound.org/s/328995/), 장작불 [jmehlferber](https://freesound.org/s/370938/), 시냇물 [MarcMatthewsMusic](https://freesound.org/s/420557/), 새소리 [Anthousai](https://freesound.org/s/398736/), 카페 [SpliceSound](https://freesound.org/s/260123/). 장 사이 알림음은 원작의 `chime.mp3`입니다.

나란히는 앱이 전달한 본문을 문장과 장으로 나눕니다. Supertonic 3 모델로 컴퓨터에서 직접 음성을 합성하고 lameenc로 문장별 음성을 MP3에 이어 씁니다. 임의 명령 실행, 외부 글꼴 불러오기, 계정 동기화는 제외했습니다. 플레이어는 브라우저 저장소에 재생 위치와 청취 기록을 남깁니다. 파일로 열면 브라우저 설정에 따라 저장이 제한되거나 장 전환 시 잠시 멈출 수 있습니다.
