# Schema Migration — Django → Prisma 8

Mapping from the legacy Django backend (`apps/backend/legacy/django`) to
`src/infrastructure/database/contract.prisma`.

**26 legacy tables → 26 models (two of them new, no legacy source).** The
mapping table below still reduces the six legacy exchange tables to
`ExchangeRequest` + `ExchangeItem`; the cycle aggregate that now sits around
them is described in § _Exchanges_. `PlannerState` and
`ExchangeCycleAdminAction` are new — the legacy Django backend had no
cross-device sync and no audit trail, so nothing maps to either.

[![Database ERD](docs/erd.svg)](https://erddocs.com/#sql=v1.H4sIAAAAAAAC_81d7XLbxtX-76vYUX6YbEjKdlInkSZ1ZIl2leirEpU00-mYK2BJIgIBvlhAMptmpr96AZ33Gt4L65W852sXCxKU5VZqo2ljElgsds-ez-ecXW5vq8oatSgSO9f9L5882d5Wo9GFeq2ja5PF6p9_-18V61JfaWgV5VlZ6KiERtjuwNhkmqmiSs2OyjOjivxWLUyhCqPT_m1epLEqZ0k27aksV3G1SJNIlyZWtizgqqXLk1RPLfZWznSpIp2pOLF6WhijbpNypoyOZiovZ6YYqOGNKZYqNVMdLdUiT5fzvFjMkkhdFTqLZthLZ2rK4ftoprOpGS0XpqcS-y7Kq8Kad-b9Iil0meRZT-koMgsYy6fwxsikMKirPE-NzmwXnsCeCrNIdYQ3lkorCwNOjTJZNQcypNU8GwgVvn64P-zuIpnqotBEdDXPY5OqzjwpirzgoQAllF1mkfopv-o-_PuxR6X2iWCK_v7593-oLXxrbHBVtnbU0fBwv6eOD-mfwWCgGovfsTKDJO5xbyt_OtKxmcOqLY0uugM346dWbfFCwZNbSqfARfFS8VJaeKrIrW3tEPsBZrK5GvPAB0k8hlUkWjl6-q6hZxjuYGWul1lSBnO11dVPJiphsq8Pemr_9PhMZqr0lSUZ6NFr-3qa5bZMokHryNzLgfNyC5MAfrcgSymNY5IXKB4WmKpMyiUQkQZ8eX7UPk2_8rOktCSYeZYyQ_wmj6KqKAyw8m-w687i5l0e5XQl0e-SuNvaI7z7JrEJjge7AwJiZ2ff4Q2N74KvMDdlTZHodKCOq7RMFqlp7YwJbFXHDKYD4hH1KTNJl8TaznRhiFMCigPT1Ctx6ifhVwIGIkvRY1oh0UGmM_7G79zaaR3Q6wMFGoUG8uLZi99uv3jZk2s0qvoiLGxrB0yIkInGq3Qde_YFfVHh9KF5a2dWz2H29QyREYmlm_LAfFwvw6buonwOLJWURnVAzliUlM5iejTTZVXoVF2bZevDncivwKE83BNaHsZdmAkS3NYaG-gNLFC2syVqaVgPryKJRYsqa6fpfqotkmkbdUWSx_hJx3PoYFvlk4kpLM3CiApXMMM5XErT1t6wDT4WsA4alTJgscdQ04-g9p8P1OHB8GR0OPrxwUfLVuQSllD9_EQh56FqIhusvoFv8L6T4yHocpLcLZCLz549f_HZ51vQGO9VaUo661NVZcn_VGDsTw8P9mFRbvXSguuQ3yQxLCmIM6o0NP5oXvMqK4Gbr6pSae7IllUMug5awDrjWsWKGCdOCuC3es3neqkyA7Ye1vfGqDSfTqnpQI1AGqgr33aSgtmZV7aE3pM0VVdG0VjLXEUwEuBdEIikQO0TQ0s0Up0z0Nhgyix3VWIzq04uj46A0Sy6H2WSwXhgbDxf-BSb98Z2B_CEmeskFeq9Ut9wC7ieoXzL9Sfc89s0v2JaGBDzMkEXBhtA3zP4ootottxRF5dnw_PLi-G5-p3aOzg-PIF_8etA7WVLUJfcF_lCfBtorK_yG6ZTvjBsNliIFjoz6W7Qp47jBD0ekKAl9zTLU5A6WLCyqKIygX5gZUxZLWCg2BI0OLCLAcqBPgO9EBc53BL1ADxSRgMiBPoqEbw-dhPs3KIHB2NZ0sigtwrfih9A7XdVCu8CLsn42T0cr_gZ8q0WYuy_AHcMGRX59hw_fxObiQYL1MGJdZHGvMLxXqkO4N9RMg8aZfltp0utTAZdpXPgPBvqjqG__Kc_YyvhKLvPnbpWcvncwDJbaEpXvylMSo5kZ8s1oMfyYqsb9jXSBfijrrN798WPNbo6JD1YDz643Bj-mS7AYicLzUs5XL3sZusnL4OxKzTxY4TGoK8t9bbi3PBlaqLr1QybBYtcN6uX2YbN6svUlPnt2JSaPGH_UtYh-4279AB461lmiosSVi8Yw1lwuUGp_WWUGnrzXtQk1uodeOwX0vmnC43qAIKNOJ-DioEIiTRYpmZluThFbyzK8-vEDNT-DBy-TOWoxb79YYRG3ZMR_CAOMG7yiJQVWrz9i_M3qEtLQ-_0_q95n-DqiHM4KSAEg7hsIEpd1oD0OmrYmX7x25dgEakxj4XHSboTRn7rhm1FxYIZtvAGE--AkB-8huhKX3NnnSuIAatFjyIh8AN6qIkhPCJti0Z2mRiI8CpLc5DZyUsteIDwoVqIztF2xr6RG9SNTiuzy4MhioBKnM76sLSgbpZILq0mGl6Ej4IPOJkkwC-oF-iR3-NVMWEKjRjcQHV1GNg2ucRscOk-1eI2weHbHfUnfvDPvdow4dUEr-TZAenCHbWvLfpp3fupHWQzCDaNDRqhLvrmG7IlHffObnjNPwKXf3kMJ-PFQF2eHH4_PL8AN0Pt7432jk7fkuvvI0xgsLl3aTnylWDzkdySNzoCui2Jg9EhzpbzxsIi-2y9GV6ebXkj6xb4ldjZ4XvkT3A_fsqTbMfbKoo6wB8gt5KDZ4ssDyZ5Qi9NfLRyvHemtrmzs_PTg-FrjlbgGVPeGhAX_wA72VouLJ3POtfZ0kVAYhzPCFJRXyIHY-CXzGWU8xfzgVdwR0l2bR0RvKb8xVFHDGTtttHfIThRzMxMn_UYt-PUB0bkzYA7oHPtBiKRjwYQFYVUDiWJu0ZEpfHIlvqr2jqm_9IC4RuCQUKbxsvFxcTISzyI5sgXekoB8ECdgP9G5qBUb4Yc7WTsO-qYXM0OKpNj_RMG0TAq7i42UQrrhg26PQh_FqVE2aD6zG2B4RJyewpExyk030usXzoPc5FE10A7ioTT5NqAbgeZHZCZeVcVKd6Zwph21F9MkSM0Zqs5sAIuLd5uEvC-WqNaxNIIDPsiB14d-Esd8maE8dr5RgURpg0D6tr62g2mGRzZ2j-qwye4F6ooXESvnbzcAUd7SXHyTDaN0ZgPiEJDDwQMLzMFle650Emd8q9pUef-uVWNLmy_Ua1LAEys67-rAA5reZl76L7Wg4kZd-pR1pF30xoEV5nce4I8uYHhiqlOA4XqspnHa-nSddy37KbDGzmE70QchPeUjWYmrlJw6yUa70kcQY-wy46uR-iZh4qJMBzxPS4cXLRzB-wlI6Khg5oKIK9a8lowrnXcheW_gad0AzxLdPDeGogFSsEs2BPBWFCGJUgMaS_0gNFtYyRGS7gSYFNAHoGOPOBC4A54R-Alpbwu3Ojl9osvBPjSjHUFely0OOpwrwh0VYINA1WBPjirBM-WK1wpTPkwPOktQqDcXx80jIEXQguDA4excBr-OWj_F0ylfaBRAnwNZCRaiiPqKIJr6jQuqFHVeT4YvOzSMsPbWNe-yOI-Pssd4pNbEAlT-34K5jtVhHsRiO9DdVLd44BLsYdxT93OkmjmYDS1Zo6CwUETXU1nOMzaOCN7_4jtmPTw-Jg6ZuZrmlXihTHiZmM1B_6JEYKoR7TjHk0EdgCB6wfsGzyNbsuNLpaOKx2winzEVisQvs7rA-4P7RxhndgTEBO_M84ZgSwugVbkBsGS3RrwtEvLICqvhHUR_Rjd7TGPBqxY61TgW05rhk-Te46BgvWdQbT11GErYOVIwvoC18RG4ptgbZqU2HUaobFsTqNAFDDT76ro3U1ibjf2Mbg_OBDay4a5vFMVn4b5jno1erIyvVXeKKtFahzBZS7YTwTBK6iNgRpLxqLOhbRBzaMQFq4hYNLpNQp8ZSKNOb11YPoeIDT2RTj0rhMOjHg_FjDGXgQzxn-T2LThw2xJAsZacXMbGo_fvXapmcDZqAz56Y8I8bwvsO4NNNJjD6N-vdv8YaeZCI1_b9Jcl03pCFbWedKqU-G1d1OMewYN8Xm1ymFf__Nv_9dt-K9e58NLXpOQvx2O1Hb9nm2U_1dJbL_G7Bj51qZsqAIR-VoVcG8urYe4Zl6hX9-fmDLCbLEylObNG2jgLAj4vRhvbTEMKDmFOsGwwd1d8YddBqKBqJ3RxRWQzLZAY6eL0qFfEgRuQPmQqUP0bgW78x6hk2BxA1n0On-6S_TaPUbfTR1GIlHWxIu47U73I2Qu8d2J2IoAF7j5Zl0bqU69cjiW-tuPpJ6c5Qjk_uw7MT8jTOrB_whJnutrUVshxcg2rdA4ePmb78T0dNAnoHkfxttlLp_C4bQO7u__YGKRPr2zLb9mbnQGPDmpUgQegsyG0AmCxEoXOisNm9Erk-bAwmXu9TH3E7oCPGnkGcT6ibkGDVMV6qXmqNav8koHxG7RWHfNc12LefZqQgXNiJc8yOfokDx7jm7kjcZCiyREZmGkr7BZVqWp-hpMzTWY5YzzdxhTh09d-rjYGfNX4e0L4PxoFRl6oIDbpnm5H2oYdeGurGuJuzILBOG_QU-1qQHacwB4741j4fVUwChf0ySb-xnldS-sq2gYG1McQTen2Lw5Du6BBnDvHuoRNHQbss_dYvbnrlc0JWVFPKDzQaXgFYATf7E8oa4YNIbzIZkPVepZkU-MtXnRUKsOmVsB5ha-cQQPryGdr5qJ1jqARnAeYmRExVF0MDJIwQyDpiHB60gpFBckqVstU8xcxhY89VrhkuOlY73A2M2D-BNMZ3IcTrBkC8SKEmCJ6_2k65RI4Am7UafYBKI7DPfGLaU4ch8idozs5BvMDfsDn_HGqOO9kx-9WcfxawfIbo224ImorCCkRk4QFTMYPH_mXpPlBTAEFqkpxI1ZoQDlTDxFTNjWdJvr4tpQBA8Xx1QohrxhYggdfWgPVMOuCD20VL-C9AD3pqq_vWNt7whB3wSL4TuIOHKRG2hSGLfx2dBam_BAscEOTC2NUYtS3FzmtfccsR2jEeVVGpOVrMkjxKyywiwKmFVGLpfPFgncg690bCs-AK4zP7yK8Y4I3R2dCchL_2Xc95RvndJ_h1It8AxU-UWVxXrJ83fVYOM40WPV_5161sdawhgRU0RZMGfERtFFpE2fVhi2J-kqKhgAYS2WyKzwltPJD8Zc1xH6cZJVuFBAL7AI8yTOMNodqCNe8gpfHZsomeu081nveVfN0GtyoeRcxysVBu8QC0r1otMlzYFQzgQ9bwiQYGXMFB0_8JcwH08VjFjMBcqPhmdBZZU8IBlgXHEBIlyUK2ke0ZUWmXNWp2lvvC6xaoNMruRDkEmFLygvv1igo5BkkrQg_nRAIFff4BN0_Qnn7rgl92EH6jvE1bUlOAcstmIMzQnVuBaIcR2MSh0TdtQv8z51mFgqFvHc6aZJrIm91FgsiRxSKOTgFk-Gn_qIOI_FycV49HaJIZxxa4vw-KmPxnx5dD331hXv3V_kVbwPaN5Y_wbZagfR84ufpiPmYxC0tnQqMJHtZAxG9i-TMuyjQc7mjUdJp342UBejS6zagn_3RsPHKDM7yhFS5vSsg1Oljuqp9SkyZlz4fzLNyBMdtIRST8K6qRudJjErHrB4XAPqYnFdQ0c5aPI-aKUF27WZia6prm_PF3OB1CcQ24PHnC6ltshlWcEcWjLSpE_CpMVIfapGZ13HxrXDTDzsEvlraXxJ4j9ECv8uuX8QiX-g6APdwrqaUzIiJgg6GIPkUi32O3Yp3wKckU-pdjMeeKlhMt1TAT2wtHw-UGdHe6M3p-fHav_05M3h28vzvdHh6cljiA2sSHIFTEhcWTvxLhWGSSVXGHq6MBnD6rez3KeopAQavdGiTwDmRGd9kI4d4ACbp2TuXeOnJFsBlNxT4jX0SWTIucYiVixiNpnwxjHZQEZHsc6PahF1ZrkMb6DOjSYfcIv8Wl_tTCV_W0pPp4WZUq0T1QYeHF6MDk_2R_Rmwl_ROtdDctNFn8xZ6ratEWPakVFnt9HgAE_X8PFitrSU5wLxxg5dBXk5A20xnQl7xgvwPUryJpJstQml7tAV7oErBrOhaeaZOMgygBLjGSdGNEevLhpQnc8_Bhy_E5REXh6C54_EwLFwZSMuLYN_WBTisKzO2eXorwfDo-FoqLZvngcop93eSeJtgQu3d_jDYdzlDKHrikKqK5dnimPgEy6NyjPnKkn-L6i99TqhqkBAV3MSvwqgZ4MKJecW65vwz9c4IR4Su6uN67VCDK6jNl9PyrQoPYjfwryFlXJfKn8170FkUM4J-AZ1eAsajZOtdWx_19R7fjI9GX4Y6YeVqqF5Wi2O8ebEV509oL16lKzvilG4RxlCQJGVvE1dfbeSOvgYbq7r9Vaq9h6EiP8tWVmj9Icxpoc3v78dqOEf93-_d_J2ePHgFpe2xYXb7oglDg7Ph2CQUKvf5gQsxc5tBPm91Vgcerx3_t1wBI7B_pBgcJRnAhhB4pfkN4Lkg2eSzKHx5flbdLaxXebdYHB7r33dCgS3BRhAKzSUamE24GkyMRGW9qIfjXhQ7UMVDBkO1ClncmjfAW8cAK3NMTVPjhpgMXElGVKcGm5CoBgNYQxTuIqPjLYLOsN7Njw5ODx5ixDI3v7-8Gw0PFCBmZKRxytN9_dO9odHR9A28PzJGoJ9uW0SnodFpJce4JN7F3z0fd2HOpx2UHtuOXCfmtezuGE0J6SMCgR2wb5hhxDs53Owrsd7o_3fw5Bv0dnh6gpaQvS8CglTTNwTrIH3sGUqzskw0yA4VklwSYZ_PAM-ouqQiUuHWMZaigp3PNhSlsoHN07_N6gTrByR6BRoRAxIY22QR7mXCqGOQtrQksliERcLzkf3BYKkXa8wNF90b2XD6S52pxGg8wRx1CWUUrpBwrh8G12wNG5B1HgOvEs1Bt_jxtXtopdBqcan0kjQU9pDywNQKfTty8mx8QqZqPj9YzmpQSBij3rqEKYSOubrAKhhQLSn9j5TUh1OC1NazAsQSAi_111BpuJG2FUtPcA5hyff7x0dBs_4u10cXAnuNg7_yuDaIUQYszSiIUQnFUQlRVATfXQqQKKdz5Yoyj74J1999WLXv4fgLYogeK_nnBQTesw5do2uZ2GCOLzzyZcvv-qShGSiFODSF593V1YIEx73XyDlxiNL9QMCzKxMgHdBvc658nXHazOvojuswMHN1V5-CTIvaWc0xTzIvT0_4L6TbVUV00Cx9pQkbWK0mghUY6a5P9dlhBu7WzjwtEimSRaYkaat8MYAp305On1HYixTRM6agNvCW9Ek2KENBxYBI3OT5JUFrTPBTealeV_S_tGtKivZRSU8O_zM9S3yRd9qWP1s2k8yWNU5rd0Wz4D8ou_9itKeE5rC5cnofLjHS1N_Oh9-CxOjj3s_7B1C-Pb23eEJBsgcF_Ns1neRofSiZ7S-m4xr-c38ivZRUpYBt3bgpivUOzZysVYR47JB9HLxhyN1en4wPFevf-QtVwfDCy4iEwASwfbEsMZ9IvkzMm9TjVKjxvjUWN3mxTWCwhq3x2B19YB2sTmNKE7-Lu9he0KlfWnuysY2b15r7FTbbuxTE7bx-8OI0PAYkpNeouquhJbnvKffqgPacug4Djcq13wdXHUfL4mb3VapgWMy4W7CCsRO7my2kj1WEl6ng66RsJDJAQHNZmM5UGMscx-7YwmYbszb-PjKsQedLlXFK5slkwkuxkro7HKkzZKQxr6LtchUQjgCkuvQhy-177BZ2xzXU3W44vpq8d8l53thSnYhCC9wdtIRhzenLEBPT7C6VzyjTqAkuqR2sAeJyZ1aZaLSoolL6R1AzMFiLihlnIU2HFHe-ZLjmzphW1-Wyb-6ezdfMPewx9bpY_e4fKrhVHPQjXq_zafx64WOjQujv60gTp4kkmJCK9ScMCj5uX6vXjz7_EvMCDE_UQ3YHNGLqVnZaoNc32DqgTosJZeZBwvFuUzcxsbMvtNweqTkhVY0dHPYI6RGkvxk0IASrXL8QF9C4asqi1O3h7fzyVdfvOyivsD3NKhD5QERLGgcGvmyKgj0I1yNM6wyqMz0A-dFnJVfY_WNUkGFU5Dv8bVOjSJKdIbCwoee11PaNjyLnU2VU6t1Sm3lU_VYN1VRrfZCz_kzDxiIX2hw5l1OWCqliFmehohmvS-achaLhZSHE-JKhR1-HgLsby5rCWQzmPwHAvWWpflgJYuQ0-caNtXJ9KBFrS7q6jX10EN6uEwFScrKJlquy1qppi7pWB7WZCtYk7MJ7bcbarN7t0k_C2OvVvPOC_BpGNw3zDzXd2LMBT4xx310BFKa6gXmB1BpoI3n7LfkuR2ETVEtuZ-u7h5k_1Yq-6jExu3RxVH06UrzWCEKjwrwNBFqJ1ZA48cI0o5zam1JmzZHP5xysg3BT3LrXZ5owbkAZx3xssvIU1BIIdksyOUj-2-jOkTgXq5J5IiwvEv-cTEK1rs4ART8L9IZan7zHstPaD9H_1Yv69AconadpqvuCCnpnx0TNfwLcpVUk61a4U9-8iPQTwqGwJApKd6gfKkvFAmOqwrswTtcqW1JmmAu851UcomHYd3ZVlTHs6uucvD40FsGQaJyDLc79By92gSPtaHjSnhYO0DYlMJMLinhtIihVXrK5UVc9JMaAaikpE3CaBc5i5fgDSm67DB_dAHIBdW87vPEWnbUYe3cBkppR8kMI4UkuK-djslSGpgZIyEn7WJSBzUAvJq0_TcxcEenX2Ni5N-1wU1T-6HSZJBIcXbuXc1M3OfHLiO4X3WzpLZaCpq5mw9VNbcUNDfO9PmAfW6vgv01mOm2utr_pLVGeNgUDR_VQ7cDf6zdXukCb12BfgY7oumoF75fb84CTTFfqI51kZZojgCj7u7KxXOjuU6zIDjgdobxF6lOX3fKSiLlyDXJBNvC4HU_QDEZGEOdVJUO5mPj6kFLd0iM56YgMU5GjIsBcdhNdK4Okdb3WqzGSQKc8YZ4TzbVqDBvTL2O_WpvCM9l-7jSDVck2gKR4uVwDw-W3Lj4gzNIYuV66p6ppLUTJzY4Xq7b4CYymhyURBv8aDE699VRG3ZfDAaDbrMCWyxSxocsqTQ4NQQxQsTXIjxGaNdbI3ccE5lYMYhUouSG-1S9_Kx_tSxF4yXIGxAEIzXBNaL3eWcO66YRJAO7XIOHDXh_B30WMLiYZgBPMAT1e-xE0bGYyVVVckSJqQgKjQmBdvULKF06W4cxGgkR-CJHPDaAWMzIEDLePChrty2TwJIxNaUEzSR5EhqxjvJIHtXCgs52u7zLGtLaUWOCSgjCHKsO4yYIimPBLlgH2SjaoeOwCNQG38MBDbIZFha9_N7pgL0SWod4d3fVCWQdsbZJKcSlwr8NGFVD_FcdR1EB7TrAzzfYMbYK5tZnUDlElxLLDFa3v5ORbLeFbW1WqE5WCNXQQI2yiWblRECLO-I1OTxyg5Jq5Kg2nRZ11_Y1oDgFebaN3C78E-re46ClUCvxUvZqEjSVVr1gG5sgyVs37bqASLbk1mk8StJQvZY1KX50whFOm8415dKfwAw7dJcyVAwJJ5m43sYBXJzlQ5TJUhKIjiJdKWsK-gxjokbFiYRFjxAZNUo5wg2gG0IWPB9uwQV0ITV8JCMKuioyh7GBbpPZU6wqGxyaNOG4oRmOSAxSusThoFkxctkoHvn3Aw4a64ELA8Wb4lB4nkvZQISZlHiVP5iVGp7XqsuVNFG3QeCB8H6dhHeX0MSl_Bc3mJN6l1gNui3cuTVJuUvpR0lcon9msMJOMgpcLZWBu24oWAteVyubTV5Gmx_hpWrkwLmO7XJWHmxnXEW0rwbtHDume2HmkI1fS9qQrFIjcyjHLa0eEUl296rwATIpml063EOQY81HrDEPcMCMETSQClFwl2iPKJUH60k5UbTPmUs1dARh7ikCl1utlew7bEppi5A-vIwKecKA21FsbT9e2wv98x8Tf69wR91Hg0HCy3JyzQI99D6BYrqKYXXAn09SWoko8E-aXoZ1B37LkTSlHCwgLJBnIdbPlA02aSXzecXQHOp8p-dXYgnOitYaRcwm5hO-eg6RT-lz_ZxOFbwNtyxhaG1J0gLob4yyyJ4ChFBlLu7T4YUoDx-_0D4wrvoATyviwlsBANU5QnlySCC7c2K00T_kClYIqV7jCNCBxoG5ZaI8C5O4cAejgrYme-UUcoqYFxXERpi567CndxiPqfYAb8iRy3BL1nrcFUcSD6uOZXNdXVxRaFI1JEBcPjHTRdyXoe6qZFJrclcjlBnMZ-tiKcZ0Ukr7YDU6nzx_9vzLRnVGAd2XpGDwNSIQA3U4IV31JISwENYEy1Kgi1rvcui5DKry83agmN82yQuBndEuP5gVtz0B9hkrm-mFneUlV2hbTqaj397xXkiPNje2aYzA22lPvm5Kvf4H1EtD1oU44QtZDr2pbXmPPPQx76klps3hJizGOeUbGgB_m1WP-n6Hv6zHv3e5mqv3H6VM8yUovZPz06OjY8zSng__cDm8GF08xhYJnzipz0-p9-HY9a05_1rJwMMfyumKA1qLF3dayyw5-Jagvhc0EUjUKzJfbdAstNS3YIv2msaJA4MkC-LGJvq0UpX5gZDzI6LNB8rX5QsJxjYebPLLh_nEJ8nGXE0LK7yjJjq1oCfxaAyrtuj8aHQFuXjI7wLbapiNLczd41lfkv46kZNGkEXe5gaPG2CtzHVqZ6cXI7DB8ZIzbYIGZmSXflZhfgZRVT829UuwsZvOg0v-4jGTwmCQgrVp9eZXk_Avj4yCs3e5NMMfNUk7Vig_h0edgzLyZ9iAzVlUKRluPId-g0AxCUms7nbq1iTx33DrwjzYrzCr4uKK24zTV25HVoF-P5DzJgkPOxpEcs6kS90ZPAKA1jZ2Zz7UDEG51uYldxpDjpGonD7EqwJO1G7j4GWpOiC4hNvI2_GshZ5EK5jog4_2Fsvw0FMc1OeQ44Re80_N1GJbFpW5CzOW0bTgw65wyXvnngP-O9sMvhhg0d3Z6fnoMWzWBGYGEi2_M8M62m1cwZRVVOhFkFJonL-RpIzIBudYSQ_bP2dzE_2y_bPwRBL_sj2Xo8UH6gyPmoiQ7_hHUvSEfl0A1RoXc8d4eJUTdb8zu-2cchJyfFfb2bp--9CEVYC6_24i7PLXsZcIR9LYSfQoTPYlbSU9ORme88ZrWpjLQ4gM8wR_AeRaDijQVOLbxzJddZU-whHWoqeCDdl4mB4EMjdJ5E9A25GzJQLbR1Zj-RRTPnjMMP9QEnISRsT8i1dcHtKpFshsz5916wPUgPX0pPRHVnBeln52IcJyhid8uKT0HL5V4mnZnGAKN048zRLP4YHhTis9xU85PkvFLPl0SiDILIlhju4gCTSBlnazguXmX5GgUW0p2vfJvxsB31WCByO72aHqtV30kZZ02AeefZFeQBAKL3WGf2w5Zqb9twSZCynceXI5x6YlFm_z6d1y6v3MvJe2fLRilmdUPPPtxelJt0alJMHyZojl03khORt-VQcPUsmLEhQunvTPpTPYpBGDYnPsVM6SFdABFIRe9OTUsi0saST3b0vu8_beCitB-vnCsqmYJoI24yHX_owXPqEfln1O-F4uh_dDk_oHgajySH4xjecJ1s66jSMz2fiBPb-mx-JqfkXwRUDqI8xp0ehoyySXD5HFa7AxrOAkxTJz2vhckSWqBxKlCbM-EBiYc45nRXKB-Ng7nGNfLE5Fy3SkAeY8-vTyJw1g9IqPx8FdzHgXl4cfIL7ourGjDZPd3Dt8tq77pYRgP_zqL42dgpNGh1s6dIUUBQH59W_TuNJQ1OYF_3IVgacWf5HO_8IJc6P_HYbwVyZatkO2xD4P_aMEwcnr9TmS_uBI9fXKybdygvETCVlMy_FtbcJnOd0CjlkoSWv5pk0xR3MbpDul8P8Bfd_FooRwAAA)

---

## 1. Table mapping

### Identity

| Legacy table                | New model | Change                                                                                                                                                                                                                                                                                  |
| --------------------------- | --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| _(Django `auth_user`)_      | `User`    | New table. PK is the NMEC string, so there is no surrogate key to map. Legacy scattered `user_nmec` + `user_name` across six tables as plain columns. `email` is nullable + unique: OIDC provides it for real accounts, but students referenced in exchanges may never log in (see §7). |
| _(Django `django_session`)_ | `Session` | Opaque random token in an httpOnly cookie. Replaces Django's session table. The PK stores **sha256(token)**, never the raw cookie value.                                                                                                                                                |

`ExchangeAdmin` had **no successor table** — it was a one-column username list,
and it becomes the global access tier on `User.role` (`UserRole`).

### University catalog

| Legacy table               | New model                   | Change                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| -------------------------- | --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `faculty`                  | `Faculty`                   | `last_updated` dropped (see §4). The one-to-many `course` FK is gone — replaced by the explicit `FacultyCourse` m2m join (a course may be offered by several faculties).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `course`                   | `Course`                    | `faculty` FK → explicit `facultyId` _removed_; see `FacultyCourse`. `plan_url` dropped (zero consumers — not even in the frontend types); `url` kept; `last_updated` dropped.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `course_unit`              | `CourseUnit` + `Occurrence` | Split into two tables: `CourseUnit` is the abstract, year-agnostic subject (PK is a synthetic serial — Sigarra exposes no stable id on the URLs the sync hits); `Occurrence` is the (courseUnit, course, academic year, semester) tuple whose PK is the Sigarra `pv_ocorrencia_id` (composite `(id, year)` because Sigarra reuses the same occurrence id across years). `ects`, `schedule_url`, `semester` and the per-occurrence `hash` and `url` move onto `Occurrence`. There is no unique `(courseUnitId, year, courseId)`: Sigarra creates one occurrence per semester for a unit taught in both, so a unit/year can legitimately have two rows — one per semester. Uniqueness is per `(courseUnitId, year, courseId, semester)`. |
| `class`                    | `Class`                     | Composite FK `(occurrenceId, occurrenceYear) → Occurrence(id, year)`. `course_unit` is derivable via `class.occurrence.courseUnit`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `professor`                | `Professor`                 | Renamed columns for consistency (`professor_acronym` → `acronym`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `slot`                     | `ScheduleSlot`              | Column renames only (`day` → 0-based `dayOfWeek`, `decimal(3,1)` hours → integer minutes). `classId` is **not** folded in — see `SlotClass`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `slot_class`               | `SlotClass`                 | **Kept as a real join table.** One lesson genuinely serves many classes: legacy `is_composed` marked slots shared by several classes (a "T" lecture shared by `1LEIC01`…`1LEIC10`), and the sync writes one slot plus one join row per class. Folding it into a single `classId` would make a shared lesson unrepresentable.                                                                                                                                                                                                                                                                                                                                                                                                           |
| `slot_professor`           | `SlotProfessor`             | Now a composite PK `(slotId, professorId)` — legacy's table was shaped as OneToOne on `slot_id`, which silently limited a slot to one professor.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `course_metadata`          | —                           | **Dropped.** Its `ects` moved onto `Occurrence` and its `course_unit_year` (the curricular year) onto `CourseUnit`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `course_group`             | —                           | **Dropped.** Legacy exposed two routes over it (`/course/<id>/groups`, `/course_group/<id>/course_units`), but the frontend never calls them and no other consumer is known. Confirm no external consumer before the legacy DB is retired.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `course_unit_course_group` | —                           | **Dropped.** Only existed to join the two above.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |

### Student state

| Legacy table        | New model    | Change                                                                                                                                                                                 |
| ------------------- | ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `user_course_units` | `Enrollment` | `user_nmec` → `userId`; `course_unit` is **not** stored — it is derived via `class.occurrence.courseUnit`, since a class belongs to exactly one occurrence of exactly one course unit. |

### Platform configuration

| Legacy table                  | New model         | Change                                                                                                                                                                                           |
| ----------------------------- | ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `exchange_expirations`        | `ExchangePeriod`  | Now occurrence-scoped only (composite FK `(occurrenceId, occurrenceYear) → Occurrence(id, year)`). `is_course_expiration` **deleted**; `active_date`/`end_date` renamed `startsAt`/`endsAt`.     |
| `exchange_admin`              | —                 | **Dropped** → `User.role` (`UserRole`).                                                                                                                                                          |
| `exchange_admin_courses`      | `AdminCourse`     | `exchange_admin` FK → `userId`.                                                                                                                                                                  |
| `exchange_admin_course_units` | `AdminOccurrence` | `exchange_admin` FK → `userId`; the row is now scoped to an _occurrence_, not an abstract course unit (composite `(occurrenceId, occurrenceYear)`).                                              |
| `info`                        | —                 | **Dropped.** The scrape is now a manual populate step, so data-freshness signaling has no reader (the only frontend consumer, `/info/`, was dead code — commented-out cache-invalidation logic). |

### Exchanges — 6 legacy tables

> **Post-#966.** The port below landed as `ExchangeRequest` + `ExchangeItem`.
> Since then `ExchangeRequest` is an offer (one proposed move, no cycle of its
> own), and `ExchangeItem` belongs to `ExchangeCycle` alongside
> `ExchangeParticipant` and `ExchangeCycleSource`. This table records the
> original legacy mapping, not the current aggregate.

| Legacy table                      | New model         | Change                                                                                                                                                                                                                                                                                            |
| --------------------------------- | ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `direct_exchange`                 | `ExchangeRequest` | `issuer_nmec` → `creatorId`; `issuer_name` dropped (join `User.name`); `accepted` + `canceled` → `status` enum; `admin_state` → `adminState` enum; `date` → `createdAt`; `last_validated` → `lastValidated`; `marketplace_exchange` FK → `targetUserId` + `status`. Gains a `type` discriminator. |
| `marketplace_exchange`            | `ExchangeRequest` | Same folds as above.                                                                                                                                                                                                                                                                              |
| `exchange_urgent_requests`        | `ExchangeRequest` | Same folds. `message` survives (urgent only).                                                                                                                                                                                                                                                     |
| `direct_exchange_participants`    | `ExchangeItem`    | **Gains `userId`** — two rows per swap, one per student. Class-name strings → `fromClassId`/`toClassId` FKs. `course_unit` acronym and `participant_name` dropped (joins).                                                                                                                        |
| `marketplace_exchange_class`      | `ExchangeItem`    | `userId` = the issuer; there is only one participant.                                                                                                                                                                                                                                             |
| `exchange_urgent_request_options` | `ExchangeItem`    | `userId` = the issuer.                                                                                                                                                                                                                                                                            |

**No legacy source: `ExchangeCycleAdminAction`.** Legacy stored only the latest
`admin_state` on each exchange row, so there was never a history of who changed
it or what the previous state was. The new table is append-only: one row per
cycle-level admin transition, carrying explicit `fromState` and `toState` (the
writing side lands with #991). `adminId` is `RESTRICT`, so an audit row cannot
silently lose its actor.

### Enrollment requests

| Legacy table                     | New model                 | Change                                                                                                                  |
| -------------------------------- | ------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `course_unit_enrollments`        | `EnrollmentRequest`       | `user_nmec` → `userId`; `user_name` dropped; `accepted` → `status`; `admin_state` → `adminState`; `date` → `createdAt`. |
| `course_unit_enrollment_options` | `EnrollmentRequestOption` | `course_unit_enrollment` FK → `requestId`; `date` dropped.                                                              |
| `student_course_metadata`        | `StudentCourseMetadata`   | Unchanged.                                                                                                              |

### Cross-device planner state

| Legacy table | New model      | Change                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ------------ | -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| _(none)_     | `PlannerState` | **New.** Stores the planner state as a `text` hash (the FE canonicalizes the planner object tree and hashes it), one row per (user, academic year). The Django backend had no cross-device sync — this was always localStorage on the FE, which is why this model has no legacy source. The BE is dumb storage: it stores whatever opaque string the FE sends. `updatedAt` (auto-bumped via `temporal.updatedAt()`) backs the FE's last-writer-wins merge; the hash itself lets the FE cheaply detect "no real change" writes. |

---

## 2. State mapping

Legacy stored lifecycle as free text plus booleans, which permitted contradictory
states such as _rejected but not cancelled_.

| Legacy representation                                                                | New                                        |
| ------------------------------------------------------------------------------------ | ------------------------------------------ |
| `accepted = true`, `canceled = false`                                                | `status = ACCEPTED`                        |
| `canceled = true`                                                                    | `status = CANCELLED`                       |
| `accepted = false, canceled = false`                                                 | `status = PENDING`                         |
| `accepted = true`, `canceled = true`                                                 | `status = CANCELLED` — **canceled wins**   |
| `admin_state = 'untreated'`                                                          | `adminState = UNTREATED`                   |
| `admin_state = 'treated'`                                                            | `adminState = TREATED`                     |
| `admin_state = 'rejected'`                                                           | `adminState = REJECTED`                    |
| `admin_state = 'awaiting-information'`                                               | `adminState = AWAITING_INFORMATION`        |
| `ExchangeUrgentRequestOptions` / `MarketplaceExchange` / `DirectExchange` (by table) | `type = URGENT` / `MARKETPLACE` / `DIRECT` |

The `accepted = true, canceled = true` row is real: `cancel_old_marketplace_exchanges()`
(in `MarketplaceExchangeView.py`) sets `canceled = True` on re-submission without
clearing `accepted`, so an already-claimed offer ends up with both flags set.
It means "was claimed, then superseded by a replacement" — i.e. no longer
active — so CANCELLED is the correct final status. Apply the rule in this order:
`canceled` first, then `accepted`.

The two axes are deliberately independent: an admin can approve a request while
the students are still deciding. Rejection exists in exactly one place
(`adminState`), so it can no longer disagree with `status`.

---

## 3. The `ExchangeItem` change

This is the one alteration that is not a mechanical rename, and it blocks
migration if skipped.

A direct exchange is a **swap**, so each side has its own origin class, its own
destination class, and its own accept flag. Legacy therefore wrote **two rows
per exchange choice** — see `ExchangeController.create_direct_exchange_participants()`:

```python
# other student's move
DirectExchangeParticipants(participant_nmec=other, goes_from=A, goes_to=B, ...)
# requester's move, mirrored
DirectExchangeParticipants(participant_nmec=auth_user, goes_from=B, goes_to=A, ...)
```

A single row without `userId` cannot represent this — you cannot tell whose move
is whose, nor when each side accepted.

`"accepted by all participants"` is now **derived** from the item lifecycles
rather than reverse-engineered on every read: each item carries an explicit
`status` (`PENDING | ACCEPTED | CANCELLED | INVALID`), plus `acceptedAt` (the
authoritative accept moment) and `statusReason` (why a move was cancelled or
invalidated), and the cycle's status is recomputed from its items in the same
transaction that writes them — never set independently. `DirectExchangePendingMotive()`
now reads a column instead of the row set. `ExchangeParticipant.acceptedAt`
predates per-item status: it mirrors `ExchangeItem.acceptedAt` and is not a
second source of truth.

Integrity of the class references is enforced at the DB level: `fromClassId` and
`toClassId` are **composite foreign keys**
`(fromClassId/toClassId, occurrenceId, occurrenceYear) → Class(id, occurrenceId, occurrenceYear)`,
so a referenced class is guaranteed to belong to the same occurrence as the item —
not merely to exist. `userId` uses `ON DELETE RESTRICT`: silently cascading away
one side's row would leave the cycle's derived status claiming completion with a
side missing; user deletion must explicitly cancel affected requests instead.

---

## 4. Columns dropped outright

| Column                                                   | Tables                                              | Why                                                                                                                                                                                                                                                        |
| -------------------------------------------------------- | --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `last_updated`                                           | `faculty`, `course`, `course_unit`, `class`, `slot` | Only ever written by the fetcher, never read by a route. No successor needed — the scrape is a manual populate step now.                                                                                                                                   |
| `plan_url`                                               | `course`                                            | No consumer — not even in the frontend types. `course.url` and `occurrence.url` stay: the Major type declares the former (no component reads it yet, but linking a course page is a likely rewrite use), and `InspectLessonBox` links out with the latter. |
| `is_course_expiration`                                   | `exchange_expirations`                              | Let the same row be visible through one endpoint and invisible through another, depending on the flag it was created with. Removed along with course-scoped periods.                                                                                       |
| `is_composed`                                            | `slot`                                              | Serialized into legacy class-schedule responses but never consumed by the frontend. Dropped as a column — the `SlotClass` join preserves the underlying fact (which classes share the slot), which is the only thing `is_composed` encoded.                |
| `schedule_url`                                           | `course_unit`                                       | No frontend consumer.                                                                                                                                                                                                                                      |
| `professor_id`                                           | `slot`                                              | Redundant with `slot_professor`.                                                                                                                                                                                                                           |
| `course_unit_id`                                         | `user_course_units`                                 | Derivable via `class.occurrence.courseUnit`.                                                                                                                                                                                                               |
| `course_unit`, `course_unit_name`, `course_unit_acronym` | option tables                                       | Denormalized copies that could silently disagree with the catalog.                                                                                                                                                                                         |
| `participant_name`, `issuer_name`, `user_name`           | option / exchange / enrollment tables               | Denormalized copies of `User.name`.                                                                                                                                                                                                                        |
| `date`                                                   | option tables                                       | Meaningless per-row; the parent row has `createdAt`.                                                                                                                                                                                                       |

---

## 5. Type changes

| Legacy                                                     | New                                           | Reason                                                                                                                    |
| ---------------------------------------------------------- | --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `slot.start_time` / `slot.duration` — `decimal(3,1)` hours | `startMinute` / `durationMin` — `int` minutes | `exchange_overlap()` compared `hora_inicio / 3600` floats. Integers remove float comparison from the validation hot path. |
| `admin_state varchar(32)`                                  | `AdminValidationState` enum                   | Four magic strings, one of them hyphenated (`awaiting-information`).                                                      |
| `accepted` + `canceled` booleans                           | `ExchangeStatus` enum                         | See §2.                                                                                                                   |
| `course_unit_id varchar(16)` on option tables              | `(occurrenceId, occurrenceYear) int`          | Matches the `Occurrence` composite PK.                                                                                    |

---

## 6. Structural changes

| Concern                        | Legacy                                                                                                                                                                                                                    | New                                                                                                                            |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Overlap detection              | 3 separate implementations: `exchange/utils.py:125`, `ExchangeController.py:166`, and an inline copy in `build_marketplace_submission_schedule`. Same rule, subtly different, one doing DB lookups inside its inner loop. | One pure function over `{studentId → (classId → slot)}`.                                                                       |
| Exchange type dispatch         | `getExchangeType()` + `getOptionsDependinOnExchangeType()` sniffing Python types                                                                                                                                          | A `type` column                                                                                                                |
| Opening a course for exchanges | `ExchangeCoursePeriodView` looped all units of the course, inserting one row each with no transaction                                                                                                                     | Same fan-out, wrapped in a transaction with an overlap pre-check                                                               |
| Class ↔ slot                   | `slot` + `slot_class` join                                                                                                                                                                                                | Same join, kept as `SlotClass` — one lesson may serve many classes (shared "T" lectures), so a direct `classId` would be wrong |

---

## 7. Migration order

1. `User` — NMEC is the natural key and every other table references it.
2. `Faculty`, `FacultyCourse`, `Course`, `CourseUnit`, `Occurrence`, `Class`, `Professor`, `ScheduleSlot`, `SlotClass`, `SlotProfessor` — catalog, no dependencies on our side.
3. `AdminCourse`, `AdminOccurrence`.
4. `ExchangePeriod`.
5. `EnrollmentRequest` + `EnrollmentRequestOption`.
6. `ExchangeRequest` + `ExchangeItem` — **last, and hardest.**

### Four hazards in step 7

**Class names are strings on the option tables.** `class_participant_goes_from`
holds a name like `1LEIC01`, which must be resolved to a `Class.id` via
`(name, occurrenceId, occurrenceYear)`. Rows that fail to resolve have no valid
target and need a decision — quarantine them rather than dropping silently.

**Course-level periods collide.** `ExchangeCoursePeriodView` inserted one row
per unit flagged `is_course_expiration = True`, while a unit-level insert creates
the same `(occurrenceId, occurrenceYear, startsAt, endsAt)` tuple flagged
`False`. The new `@@id([occurrenceId, occurrenceYear, startsAt, endsAt])` will
reject the second one, so the migration must deduplicate before inserting.

**Duplicate direct-exchange items collide with the new unique key.**
`DirectExchangeView.post` does not reject repeated occurrence choices in the
request body, and legacy had no unique constraint on
`(direct_exchange, participant_nmec, course_unit_id)` — so the legacy tables can
contain duplicate requester rows. The new
`@@id([requestId, userId, occurrenceId, occurrenceYear])` will reject them
mid-insert. Check the legacy rows for duplicate
`(direct_exchange_id, participant_nmec, course_unit_id)` groups first; if any
exist, preserve distinct class moves and acceptance states with a lossless
mapping (e.g. an explicit legacy-id column), or quarantine them.

**Participants without accounts.** Legacy stored `participant_nmec` as free
text — the other student in a direct swap needs no TTS account (their schedule
is fetched straight from Sigarra, and acceptance happens via email link).
`ExchangeItem.userId` now references `User.id`, so every participant needs a
`User` row. Decide before migrating: either (a) create shadow `User` rows
(id = NMEC, name from Sigarra, `email = NULL` — the schema keeps this possible)
for legacy participants and at exchange-creation time, or (b) require login
before participating in an exchange (then legacy rows for never-registered
nmecs must be quarantined, not dropped). Do not invent fake emails.
`StudentCourseMetadata.nmec` has the same constraint — the same decision
applies to its rows.
