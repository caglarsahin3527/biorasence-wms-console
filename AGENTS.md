# Proje Yapay Zeka Kuralları (AGENTS.md)

## Git ve GitHub Kısıtlaması (Zorunlu)

Bu proje bir okul projesidir ve GitHub commit geçmişi doğrudan değerlendirmeye tabidir. Bu proje kapsamında yapay zeka ajanları için aşağıdaki kurallar bağlayıcıdır:

- **İzin Verilen Yazma İşlemleri:** Yalnızca kullanıcının açıkça talep ettiği standart, ileri yönlü (append-only) `git add`, `git commit` ve normal `git push` işlemleri.
- **İzin Verilen Salt-Okunur İşlemler:** `git status`, `git diff`, `git log`, `git show`.
- **Kesinlikle Yasaklı İşlemler:**
  - `git push --force` / `--force-with-lease`
  - `git reset --hard` / `git rebase` / `git commit --amend`
  - `git filter-repo` / `git filter-branch` / geçmiş temizleme veya commit silme
  - Uzak/yerel dal veya etiket silme (`git branch -D`, `git push --delete`, `git tag -d`)
  - GitHub CLI (`gh`) veya API üzerinden repo/commit/PR/issue/ayar değiştirme veya silme
  - Kullanıcının açık talimatı olmadan kendi kendine commit veya push atma

Ayrıntılı kural dosyası: `.agents/rules/git-github-safety.md`.
