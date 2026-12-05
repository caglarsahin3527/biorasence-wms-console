---
trigger: always_on
description: GitHub ve Git deposunda yapay zeka aracılığıyla yalnızca açıkça istenen normal commit ve push işlemlerine izin veren zorunlu proje kuralı.
---

# Zorunlu Git ve GitHub Güvenlik Kuralı

Bu proje bir okul projesidir ve ders kapsamında tüm GitHub commit geçmişi incelenmektedir. Bu nedenle bu çalışma alanında çalışan **tüm yapay zeka ajanları** aşağıdaki kurallara istisnasız uymak zorundadır:

1. **Yalnızca Normal Commit ve Push:** Yapay zeka aracılığıyla GitHub deposuna yönelik yalnızca kullanıcının açık talimatı ile gerçekleştirilen ileri yönlü (append-only) `git add`, `git commit` ve normal `git push` işlemleri yapılabilir.
2. **Salt-Okunur İnceleme Serbesttir:** `git status`, `git log`, `git diff`, `git show`, `git branch` gibi depo geçmişini değiştirmeyen salt-okunur komutlar kullanılabilir.
3. **Diğer Tüm Git/GitHub İşlemleri Kesinlikle Yasaktır:**
   - Geçmişi yeniden yazma veya commit silme/değiştirme: `git push --force`, `git push --force-with-lease`, `git reset --hard`, `git rebase`, `git commit --amend`, `git filter-repo`, `git filter-branch`, `git revert` (açık onay olmadan).
   - Dal/etiket silme veya değiştirme: `git branch -D`, `git push --delete`, `git tag -d`.
   - GitHub API / `gh` CLI üzerinden repo, commit, branch, tag, issue, PR, release veya ayar değiştirme/silme işlemleri.
   - Kullanıcının açıkça istemediği otomatik `git commit` veya `git push` işlemleri.
4. **Onay Şartı:** Bu kuralların dışına çıkılması gereken herhangi bir durum ortaya çıkarsa yapay zeka işlemi kesinlikle uygulamadan durmalı, kullanıcıya durumu açıklamalı ve açık onay almalıdır.
